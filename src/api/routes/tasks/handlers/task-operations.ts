import { eq } from "drizzle-orm";
import type { Context } from "hono";

import type { CompleteRow } from "../../../../db/complete-row";
import { task } from "../../../../db/schema/task";
import { moveTaskSchema } from "../../../../shared/schemas/task";
import type { AppEnv } from "../../../env";
import { retainAssignableAssignee } from "../../../lib/assignee-validation";
import { errorResponse } from "../../../lib/error-response";
import { logError } from "../../../lib/log-path";
import { createNotification } from "../../../lib/notifications";
import { requireParam } from "../../../lib/params";
import { retryOnPositionConflict } from "../../../lib/position-conflict";
import { validJson } from "../../../lib/validated";
import {
  buildTaskEventData,
  currentProjectTarget,
  dispatchWebhook,
  resolveTaskEnrichment,
} from "../../../lib/webhook-payloads";
import { positionAtEnd } from "../helpers/column-position";
import { prepareTaskRelationsCopy } from "../helpers/copy-task-relations";
import { logActivity } from "../log-activity";
import { serializeTask } from "../serialize";
import { transitionTask } from "../transition";

export async function moveTask(c: Context<AppEnv>) {
  const outcome = await transitionTask(c, requireParam(c, "taskId"), {
    kind: "move",
    ...validJson(c, moveTaskSchema),
  });
  if (outcome.status === "not_found") return errorResponse(c, outcome.message, 404);
  if (outcome.status === "unchanged") return c.json({ task: outcome.task });
  return c.json({
    task: outcome.task,
    nextRecurringTask: outcome.nextRecurringTask,
    removedRecurringTaskId: outcome.removedRecurringTaskId,
  });
}

export async function duplicateTask(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const taskId = requireParam(c, "taskId");

  const [sourceTask] = await db.select().from(task).where(eq(task.id, taskId)).limit(1);
  if (!sourceTask) {
    return errorResponse(c, "Task not found", 404);
  }

  const newTaskId = crypto.randomUUID();
  const now = new Date();

  const duplicateAssigneeId = await retainAssignableAssignee(
    db,
    sourceTask.projectId,
    sourceTask.assigneeId
  );
  const relations = await prepareTaskRelationsCopy(db, taskId, newTaskId);

  const newTask = await retryOnPositionConflict(async () => {
    const row: CompleteRow<typeof task> = {
      id: newTaskId,
      projectId: sourceTask.projectId,
      taskGroupId: sourceTask.taskGroupId,
      title: `${sourceTask.title} (copy)`,
      description: sourceTask.description,
      assigneeId: duplicateAssigneeId,
      priority: sourceTask.priority,
      completed: false,
      completedAt: null,
      completedBy: null,
      startDate: sourceTask.startDate,
      dueDate: sourceTask.dueDate,
      cost: sourceTask.cost,
      icon: sourceTask.icon,
      coverImageKey: null,
      coverImagePosition: null,
      coverUnsplash: null,
      recurrenceRule: sourceTask.recurrenceRule,
      recurrenceParentId: null,
      recurrenceSeriesId: sourceTask.recurrenceRule ? crypto.randomUUID() : null,
      sourceUid: null,
      position: await positionAtEnd(db, sourceTask.taskGroupId),
      createdAt: now,
      updatedAt: now,
    };
    await db.batch([db.insert(task).values(row), ...relations.statements]);
    return row;
  });

  try {
    await logActivity(db, {
      taskId: newTaskId,
      actorId: user.id,
      action: "created",
      newValue: `Duplicated from: ${sourceTask.title}`,
      apiTokenId: c.get("apiToken")?.id ?? null,
    });
  } catch (error) {
    logError(
      "Failed to log activity for duplicateTask",
      { sourceTaskId: taskId, newTaskId, userId: user.id },
      error,
      c
    );
  }

  if (duplicateAssigneeId) {
    try {
      await createNotification(db, {
        userId: duplicateAssigneeId,
        type: "task_assigned",
        title: `You were assigned to "${newTask.title}"`,
        actorId: user.id,
        projectId: sourceTask.projectId,
        taskId: newTaskId,
      });
    } catch (error) {
      logError(
        "Failed to create assignment notification for duplicateTask",
        {
          newTaskId,
          assigneeId: duplicateAssigneeId,
          projectId: sourceTask.projectId,
          userId: user.id,
        },
        error,
        c
      );
    }
  }

  const enrichment = await resolveTaskEnrichment(db, newTask);
  dispatchWebhook(c, currentProjectTarget(c), [
    { event: "task.created", data: buildTaskEventData(newTask, enrichment) },
  ]);

  return c.json({ task: { ...serializeTask(newTask), ...relations.summary } }, 201);
}
