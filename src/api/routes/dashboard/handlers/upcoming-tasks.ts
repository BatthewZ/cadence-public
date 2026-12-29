import { and, eq, isNotNull } from "drizzle-orm";
import type { Context } from "hono";

import { project } from "../../../../db/schema/project";
import { task, taskGroup } from "../../../../db/schema/task";
import { getTimeBucket, type TimeBucket } from "../../../../shared/lib/time-bucket";
import type { AppEnv } from "../../../env";
import {
  compoundCursorCondition,
  computeCompoundNextCursor,
  parseCompoundCursor,
  parseCursorParams,
} from "../../../lib/pagination";
import { requireParam } from "../../../lib/params";
import { visibleProjectsFilter } from "../../../middleware/authorize";
import { withDueDate } from "./helpers";

export async function upcomingTasks(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 50, maxLimit: 200 });

  const compound = parseCompoundCursor(cursor);

  const rows = await db
    .select({
      id: task.id,
      title: task.title,
      completed: task.completed,
      priority: task.priority,
      dueDate: task.dueDate,
      assigneeId: task.assigneeId,
      projectId: task.projectId,
      projectName: project.name,
      taskGroupId: task.taskGroupId,
      taskGroupName: taskGroup.name,
    })
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
    .where(
      and(
        eq(project.workspaceId, workspaceId),
        visibleProjectsFilter(c, project.id),
        eq(project.status, "active"),
        isNotNull(task.dueDate),
        eq(task.completed, false),
        compound ? compoundCursorCondition(compound, task.dueDate, task.id, "asc") : undefined
      )
    )
    .orderBy(task.dueDate, task.id)
    .limit(limit);
  const tasks = rows.map(withDueDate);

  const nextCursor = computeCompoundNextCursor(
    tasks,
    limit,
    (t) => t.dueDate,
    (t) => t.id
  );

  const buckets: Record<TimeBucket, typeof tasks> = {
    overdue: [],
    today: [],
    this_week: [],
    next_week: [],
    this_month: [],
    later: [],
  };

  for (const t of tasks) {
    buckets[getTimeBucket(t.dueDate)].push(t);
  }

  return c.json({ buckets, nextCursor });
}
