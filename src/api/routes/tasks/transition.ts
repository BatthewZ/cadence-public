import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import { task, taskGroup } from "../../../db/schema/task";
import { completionAfterMove, completionTarget } from "../../../shared/lib/task-completion";
import type { AppEnv } from "../../env";
import { canUserBeAssigned } from "../../lib/assignee-validation";
import { deferWork } from "../../lib/defer";
import { createNotification } from "../../lib/notifications";
import {
  isUniqueConstraintViolation,
  nextSiblingPosition,
  retryOnPositionConflict,
  writeClientPosition,
} from "../../lib/position-conflict";
import {
  buildTaskEventData,
  currentProjectTarget,
  dispatchWebhook,
  resolveTaskEnrichment,
  type WebhookEventDescriptor,
} from "../../lib/webhook-payloads";
import { positionAtStart } from "./helpers/column-position";
import type { TaskRelationsCopy } from "./helpers/copy-task-relations";
import { type NextOccurrence, prepareNextOccurrence } from "./helpers/spawn-recurring-instance";
import { type ActivityEntry, logActivityBatch } from "./log-activity";
import { type SerializedTask, serializeTask } from "./serialize";

type TaskRow = typeof task.$inferSelect;
type TaskGroupRow = typeof taskGroup.$inferSelect;

export type TaskChange =
  | { kind: "complete" }
  | { kind: "reopen" }
  | { kind: "move"; taskGroupId: string; position: string };

export type TransitionOutcome =
  | { status: "not_found"; message: string }
  | { status: "unchanged"; task: SerializedTask<TaskRow> }
  | {
      status: "changed";
      task: SerializedTask<TaskRow>;
      nextRecurringTask: (SerializedTask<TaskRow> & TaskRelationsCopy["summary"]) | null;
      removedRecurringTaskId: string | null;
    };

interface TaskState {
  before: TaskRow;
  groups: TaskGroupRow[];
  hasNextOccurrence: boolean;
}

interface Destination {
  from: TaskGroupRow;
  to: TaskGroupRow;
  completed: boolean;
}

interface AppliedTransition {
  status: "applied";
  before: TaskRow;
  after: TaskRow;
  from: TaskGroupRow;
  to: TaskGroupRow;
  created: NextOccurrence | null;
  removed: TaskRow | null;
}

type AttemptResult =
  | { status: "not_found"; message: string }
  | { status: "unchanged"; before: TaskRow }
  | AppliedTransition;

const TASK_NOT_FOUND = { status: "not_found", message: "Task not found" } as const;
const GROUP_NOT_FOUND = {
  status: "not_found",
  message: "Target task group not found in this project",
} as const;

const MAX_STALE_ATTEMPTS = 10;

class TaskChangedMeanwhileError extends Error {}

export async function transitionTask(
  c: Context<AppEnv>,
  taskId: string,
  change: TaskChange
): Promise<TransitionOutcome> {
  const db = c.get("db");
  const actorId = c.get("user")!.id;

  const result = await retryWhileTaskChanges(() =>
    change.kind === "move"
      ? writeClientPosition(
          change.position,
          nextSiblingPosition(db, task, eq(task.taskGroupId, change.taskGroupId), taskId),
          (position) => attemptTransition(db, taskId, actorId, { ...change, position })
        )
      : retryOnPositionConflict(() => attemptTransition(db, taskId, actorId, change))
  );

  if (result.status === "not_found") return result;
  if (result.status === "unchanged") {
    return { status: "unchanged", task: serializeTask(result.before) };
  }

  announce(c, result);

  const { after, created, removed } = result;
  return {
    status: "changed",
    task: serializeTask(after),
    nextRecurringTask: created && { ...serializeTask(created.row), ...created.summary },
    removedRecurringTaskId: removed?.id ?? null,
  };
}

async function retryWhileTaskChanges<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof TaskChangedMeanwhileError) || attempt === MAX_STALE_ATTEMPTS) {
        throw error;
      }
    }
  }
}

async function readState(db: Database, taskId: string): Promise<TaskState | null> {
  const projectOfTask = db
    .select({ projectId: task.projectId })
    .from(task)
    .where(eq(task.id, taskId));
  const [[before], groups, nextOccurrences] = await db.batch([
    db.select().from(task).where(eq(task.id, taskId)).limit(1),
    db.select().from(taskGroup).where(eq(taskGroup.projectId, projectOfTask)),
    db.select({ id: task.id }).from(task).where(eq(task.recurrenceParentId, taskId)).limit(1),
  ] as const);
  return before ? { before, groups, hasNextOccurrence: nextOccurrences.length > 0 } : null;
}

function resolveDestination({ before, groups }: TaskState, change: TaskChange): Destination | null {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const from = groupsById.get(before.taskGroupId)!;

  if (change.kind === "move") {
    const to = groupsById.get(change.taskGroupId);
    return to ? { from, to, completed: completionAfterMove(from, to, before.completed) } : null;
  }

  const completed = change.kind === "complete";
  const targetId = completionTarget(groups, from.id, completed) ?? from.id;
  return { from, to: groupsById.get(targetId)!, completed };
}

async function attemptTransition(
  db: Database,
  taskId: string,
  actorId: string,
  change: TaskChange
): Promise<AttemptResult> {
  const state = await readState(db, taskId);
  if (!state) return TASK_NOT_FOUND;
  const destination = resolveDestination(state, change);
  if (!destination) return GROUP_NOT_FOUND;

  const { before } = state;
  const { from, to, completed } = destination;
  if (change.kind !== "move" && completed === before.completed) {
    return { status: "unchanged", before };
  }

  const now = new Date();
  const completing = completed && !before.completed;
  const reopening = !completed && before.completed;
  const position =
    change.kind === "move"
      ? change.position
      : from.id !== to.id
        ? await positionAtStart(db, to.id)
        : undefined;
  const created =
    completing && !state.hasNextOccurrence ? await prepareNextOccurrence(db, before, now) : null;

  const unchangedSinceRead = and(
    eq(task.completed, before.completed),
    eq(task.taskGroupId, before.taskGroupId)
  );
  const update = db
    .update(task)
    .set({
      // Not a WHERE: an update that matches nothing would let the rest of the batch commit without it.
      taskGroupId: sql`CASE WHEN ${unchangedSinceRead} THEN ${to.id} END`,
      position,
      updatedAt: now,
      ...(completing && { completed, completedAt: now, completedBy: actorId }),
      ...(reopening && { completed, completedAt: null, completedBy: null }),
    })
    .where(eq(task.id, taskId))
    .returning();
  const removeUntouchedNextOccurrence = db
    .delete(task)
    .where(
      and(
        eq(task.recurrenceParentId, taskId),
        eq(task.completed, false),
        eq(task.updatedAt, task.createdAt)
      )
    )
    .returning();

  try {
    const [[after], [removed]] = reopening
      ? await db.batch([update, removeUntouchedNextOccurrence])
      : [(await db.batch([update, ...(created?.statements ?? [])]))[0], []];
    if (!after) return TASK_NOT_FOUND;
    return { status: "applied", before, after, from, to, created, removed: removed ?? null };
  } catch (error) {
    if (!isUniqueConstraintViolation(error) && (await hasChangedSince(db, before))) {
      throw new TaskChangedMeanwhileError(`Task ${taskId} kept changing while it was updated`, {
        cause: error,
      });
    }
    throw error;
  }
}

async function hasChangedSince(db: Database, before: TaskRow): Promise<boolean> {
  const [current] = await db
    .select({ completed: task.completed, taskGroupId: task.taskGroupId })
    .from(task)
    .where(eq(task.id, before.id))
    .limit(1);
  return current?.completed !== before.completed || current.taskGroupId !== before.taskGroupId;
}

function announce(c: Context<AppEnv>, transition: AppliedTransition): void {
  const db = c.get("db");
  const actorId = c.get("user")!.id;
  const apiTokenId = c.get("apiToken")?.id ?? null;
  const target = currentProjectTarget(c);

  deferWork(c, () => logActivityBatch(db, activityOf(transition, actorId, apiTokenId)));
  deferWork(c, () => notifyAssignees(db, transition, actorId));
  deferWork(c, async () => {
    const events = await webhookEventsOf(db, transition);
    if (events.length > 0) dispatchWebhook(c, target, events);
  });
}

const hasMoved = ({ from, to }: AppliedTransition) => from.id !== to.id;
const wasCompleted = ({ before, after }: AppliedTransition) => after.completed && !before.completed;
const wasReopened = ({ before, after }: AppliedTransition) => !after.completed && before.completed;

function activityOf(
  transition: AppliedTransition,
  actorId: string,
  apiTokenId: string | null
): ActivityEntry[] {
  const { after, from, to, created } = transition;
  const entry = { taskId: after.id, actorId, apiTokenId };
  const entries: ActivityEntry[] = [];
  if (hasMoved(transition)) {
    entries.push({
      ...entry,
      action: "moved",
      field: "taskGroupId",
      oldValue: from.name,
      newValue: to.name,
    });
  }
  if (wasCompleted(transition)) entries.push({ ...entry, action: "completed" });
  if (wasReopened(transition)) entries.push({ ...entry, action: "reopened" });
  if (created) {
    entries.push({ ...entry, taskId: created.row.id, action: "created", newValue: "Recurring" });
  }
  return entries;
}

async function notifyAssignees(
  db: Database,
  transition: AppliedTransition,
  actorId: string
): Promise<void> {
  const { after, created } = transition;
  const { projectId } = after;

  if (
    wasCompleted(transition) &&
    after.assigneeId &&
    after.assigneeId !== actorId &&
    (await canUserBeAssigned(db, projectId, after.assigneeId))
  ) {
    await createNotification(db, {
      userId: after.assigneeId,
      type: "task_completed",
      title: `"${after.title}" was marked complete`,
      actorId,
      projectId,
      taskId: after.id,
    });
  }
  if (created?.row.assigneeId) {
    await createNotification(db, {
      userId: created.row.assigneeId,
      type: "task_assigned",
      title: `Recurring task "${created.row.title}" has a new instance`,
      actorId,
      projectId,
      taskId: created.row.id,
    });
  }
}

async function webhookEventsOf(
  db: Database,
  transition: AppliedTransition
): Promise<WebhookEventDescriptor[]> {
  const { after, from, to, created, removed } = transition;
  const dataOf = async (row: TaskRow) =>
    buildTaskEventData(row, await resolveTaskEnrichment(db, row));

  const events: WebhookEventDescriptor[] = [];
  if (hasMoved(transition)) {
    events.push({
      event: "task.moved",
      data: await dataOf(after),
      changes: {
        taskGroupId: { from: from.id, to: to.id },
        taskGroup: {
          from: { id: from.id, name: from.name },
          to: { id: to.id, name: to.name },
        },
      },
    });
  }
  if (wasCompleted(transition)) {
    events.push({ event: "task.completed", data: await dataOf(after) });
  }
  if (wasReopened(transition)) {
    events.push({ event: "task.uncompleted", data: await dataOf(after) });
  }
  if (created) events.push({ event: "task.created", data: await dataOf(created.row) });
  if (removed) events.push({ event: "task.deleted", data: await dataOf(removed) });
  return events;
}
