import type { Database } from "../../../db";
import type { CompleteRow } from "../../../db/complete-row";
import { taskActivity } from "../../../db/schema/task";
import { insertStatements, runBatches } from "../../lib/d1-limits";

export interface ActivityEntry {
  taskId: string;
  actorId: string;
  action: string;
  field?: string;
  oldValue?: string | null;
  newValue?: string | null;
  apiTokenId?: string | null;
}

function activityRow(entry: ActivityEntry, createdAt: Date): CompleteRow<typeof taskActivity> {
  return {
    id: crypto.randomUUID(),
    taskId: entry.taskId,
    actorId: entry.actorId,
    action: entry.action,
    field: entry.field ?? null,
    oldValue: entry.oldValue ?? null,
    newValue: entry.newValue ?? null,
    apiTokenId: entry.apiTokenId ?? null,
    createdAt,
  };
}

export async function logActivity(db: Database, entry: ActivityEntry): Promise<void> {
  await db.insert(taskActivity).values(activityRow(entry, new Date()));
}

export async function logActivityBatch(db: Database, entries: ActivityEntry[]): Promise<void> {
  const createdAt = new Date();
  const rows = entries.map((entry) => activityRow(entry, createdAt));
  await runBatches(db, insertStatements(db, taskActivity, rows));
}
