import type { Context } from "hono";

import type { AppEnv } from "../../../env";
import { errorResponse } from "../../../lib/error-response";
import { requireParam } from "../../../lib/params";
import { transitionTask } from "../transition";

export async function completeTask(c: Context<AppEnv>) {
  const outcome = await transitionTask(c, requireParam(c, "taskId"), { kind: "complete" });
  if (outcome.status === "not_found") return errorResponse(c, outcome.message, 404);
  if (outcome.status === "unchanged") return c.json({ task: outcome.task });
  return c.json({ task: outcome.task, nextRecurringTask: outcome.nextRecurringTask });
}

export async function uncompleteTask(c: Context<AppEnv>) {
  const outcome = await transitionTask(c, requireParam(c, "taskId"), { kind: "reopen" });
  if (outcome.status === "not_found") return errorResponse(c, outcome.message, 404);
  if (outcome.status === "unchanged") return c.json({ task: outcome.task });
  return c.json({ task: outcome.task, removedRecurringTaskId: outcome.removedRecurringTaskId });
}
