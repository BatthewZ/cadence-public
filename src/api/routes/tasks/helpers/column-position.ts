import { asc, desc, eq } from "drizzle-orm";

import type { Database } from "../../../../db";
import { task } from "../../../../db/schema/task";
import { generateKeyBetween } from "../../../../shared/lib/fractional-index";

export async function positionAtStart(db: Database, taskGroupId: string): Promise<string> {
  const [first] = await db
    .select({ position: task.position })
    .from(task)
    .where(eq(task.taskGroupId, taskGroupId))
    .orderBy(asc(task.position))
    .limit(1);
  return generateKeyBetween(null, first?.position ?? null);
}

export async function positionAtEnd(db: Database, taskGroupId: string): Promise<string> {
  const [last] = await db
    .select({ position: task.position })
    .from(task)
    .where(eq(task.taskGroupId, taskGroupId))
    .orderBy(desc(task.position))
    .limit(1);
  return generateKeyBetween(last?.position ?? null, null);
}
