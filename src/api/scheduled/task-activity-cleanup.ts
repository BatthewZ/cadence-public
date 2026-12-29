import { lt } from "drizzle-orm";

import type { Database } from "../../db";
import { taskActivity } from "../../db/schema/task";
import { daysAgo, deleteBeyondNewest, deleteWhere, runPolicies } from "./retention";

const RETENTION_DAYS = 90;
const MAX_ACTIVITIES_PER_TASK = 500;

export async function cleanupTaskActivity(db: Database): Promise<number> {
  return runPolicies({
    age: () => deleteWhere(db, taskActivity, lt(taskActivity.createdAt, daysAgo(RETENTION_DAYS))),
    cap: () =>
      deleteBeyondNewest(db, taskActivity, {
        owner: taskActivity.taskId,
        createdAt: taskActivity.createdAt,
        keep: MAX_ACTIVITIES_PER_TASK,
      }),
  });
}
