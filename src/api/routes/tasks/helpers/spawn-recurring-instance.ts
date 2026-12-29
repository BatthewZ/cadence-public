import type { Database } from "../../../../db";
import type { CompleteRow } from "../../../../db/complete-row";
import { task } from "../../../../db/schema/task";
import { startOfUtcDay } from "../../../../shared/lib/calendar-day";
import {
  computeNextDueDate,
  computeNextStartDate,
  parseRecurrenceRule,
} from "../../../../shared/lib/recurrence";
import { retainAssignableAssignee } from "../../../lib/assignee-validation";
import { positionAtEnd } from "./column-position";
import { prepareTaskRelationsCopy, type TaskRelationsCopy } from "./copy-task-relations";

type TaskRow = typeof task.$inferSelect;

export interface NextOccurrence extends TaskRelationsCopy {
  row: CompleteRow<typeof task>;
}

function nextDates(
  { startDate, dueDate, recurrenceRule }: TaskRow,
  completedAt: Date
): Pick<TaskRow, "startDate" | "dueDate"> | null {
  const rule = parseRecurrenceRule(recurrenceRule);
  if (!rule) return null;

  const completedOn = startOfUtcDay(completedAt);
  const next = computeNextDueDate(dueDate ?? startDate ?? completedOn, completedOn, rule);
  if (!next) return null;

  if (!startDate) return { startDate: null, dueDate: next };
  if (!dueDate) return { startDate: next, dueDate: null };
  return { startDate: computeNextStartDate(next, startDate, dueDate), dueDate: next };
}

export async function prepareNextOccurrence(
  db: Database,
  completedTask: TaskRow,
  completedAt: Date
): Promise<NextOccurrence | null> {
  const dates = nextDates(completedTask, completedAt);
  if (!dates) return null;

  const id = crypto.randomUUID();
  const [assigneeId, position, relations] = await Promise.all([
    retainAssignableAssignee(db, completedTask.projectId, completedTask.assigneeId),
    positionAtEnd(db, completedTask.taskGroupId),
    prepareTaskRelationsCopy(db, completedTask.id, id),
  ]);

  const row: CompleteRow<typeof task> = {
    id,
    projectId: completedTask.projectId,
    taskGroupId: completedTask.taskGroupId,
    title: completedTask.title,
    description: completedTask.description,
    assigneeId,
    priority: completedTask.priority,
    completed: false,
    completedAt: null,
    completedBy: null,
    ...dates,
    cost: completedTask.cost,
    icon: completedTask.icon,
    coverImageKey: null,
    coverImagePosition: null,
    coverUnsplash: null,
    recurrenceRule: completedTask.recurrenceRule,
    recurrenceSeriesId: completedTask.recurrenceSeriesId,
    recurrenceParentId: completedTask.id,
    sourceUid: null,
    position,
    createdAt: completedAt,
    updatedAt: completedAt,
  };

  return {
    row,
    statements: [db.insert(task).values(row), ...relations.statements],
    summary: relations.summary,
  };
}
