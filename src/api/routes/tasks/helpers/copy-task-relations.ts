import { asc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Database } from "../../../../db";
import type { CompleteRow } from "../../../../db/complete-row";
import { label, taskLabel } from "../../../../db/schema/label";
import { subtask } from "../../../../db/schema/task";
import { generateNKeysBetween } from "../../../../shared/lib/fractional-index";
import type { TaskLabelInfo } from "../../../../shared/schemas/label";
import { insertStatements } from "../../../lib/d1-limits";

export interface TaskRelationsCopy {
  statements: BatchItem<"sqlite">[];
  summary: {
    subtaskCount: number;
    subtaskCompletedCount: number;
    commentCount: number;
    labels: TaskLabelInfo[];
  };
}

export async function prepareTaskRelationsCopy(
  db: Database,
  sourceTaskId: string,
  targetTaskId: string
): Promise<TaskRelationsCopy> {
  const [sourceSubtasks, labels] = await db.batch([
    db
      .select({ title: subtask.title })
      .from(subtask)
      .where(eq(subtask.taskId, sourceTaskId))
      .orderBy(asc(subtask.position), asc(subtask.id)),
    db
      .select({ id: label.id, name: label.name, color: label.color })
      .from(taskLabel)
      .innerJoin(label, eq(taskLabel.labelId, label.id))
      .where(eq(taskLabel.taskId, sourceTaskId)),
  ] as const);

  const createdAt = new Date();
  const positions = generateNKeysBetween(null, null, sourceSubtasks.length);
  const subtaskRows = sourceSubtasks.map(({ title }, i): CompleteRow<typeof subtask> => ({
    id: crypto.randomUUID(),
    taskId: targetTaskId,
    title,
    completed: false,
    position: positions[i],
    createdAt,
  }));
  const labelRows = labels.map(({ id }): CompleteRow<typeof taskLabel> => ({
    id: crypto.randomUUID(),
    taskId: targetTaskId,
    labelId: id,
    createdAt,
  }));

  return {
    statements: [
      ...insertStatements(db, subtask, subtaskRows),
      ...insertStatements(db, taskLabel, labelRows),
    ],
    summary: {
      subtaskCount: subtaskRows.length,
      subtaskCompletedCount: 0,
      commentCount: 0,
      labels,
    },
  };
}
