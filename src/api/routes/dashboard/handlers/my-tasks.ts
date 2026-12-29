import type { SQL } from "drizzle-orm";
import { and, asc, eq, exists, gte, isNull, lte, notExists, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import { label, taskLabel } from "../../../../db/schema/label";
import { project } from "../../../../db/schema/project";
import { task, taskGroup } from "../../../../db/schema/task";
import { MY_TASKS_PERIOD_DAYS } from "../../../../shared/constants/dashboard";
import { myTasksQuerySchema } from "../../../../shared/schemas/dashboard";
import type { AppEnv } from "../../../env";
import { inIdList } from "../../../lib/access";
import { parseCursorParams } from "../../../lib/pagination";
import { requireParam } from "../../../lib/params";
import { validQuery } from "../../../lib/validated";
import { visibleProjectsFilter } from "../../../middleware/authorize";
import { DUE_DATE_SENTINEL, dueWithinDays } from "./helpers";

function buildDueDateCondition(
  dueDateFrom: string | undefined,
  dueDateTo: string | undefined,
  noDueDate: boolean
): SQL | undefined {
  const range = and(
    dueDateFrom ? gte(task.dueDate, new Date(`${dueDateFrom}T00:00:00.000Z`)) : undefined,
    dueDateTo ? lte(task.dueDate, new Date(`${dueDateTo}T23:59:59.999Z`)) : undefined
  );
  if (noDueDate) {
    return range ? or(isNull(task.dueDate), range) : isNull(task.dueDate);
  }
  return range;
}

export async function myTasks(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const user = c.get("user")!;
  const {
    period,
    projectIds,
    taskGroupIds,
    priority,
    dueDateFrom,
    dueDateTo,
    noDueDate,
    labelNames,
    noLabel,
  } = validQuery(c, myTasksQuerySchema);

  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 50, maxLimit: 200 });

  const conditions = [
    eq(project.workspaceId, workspaceId),
    visibleProjectsFilter(c, project.id),
    eq(project.status, "active"),
    eq(task.assigneeId, user.id),
    eq(task.completed, false),
  ];

  if (period) {
    conditions.push(dueWithinDays(MY_TASKS_PERIOD_DAYS[period]));
  }

  if (projectIds.length > 0) {
    conditions.push(inIdList(task.projectId, projectIds));
  }

  if (taskGroupIds.length > 0) {
    conditions.push(inIdList(task.taskGroupId, taskGroupIds));
  }

  if (priority.length > 0) {
    conditions.push(inIdList(task.priority, priority));
  }

  const dueDateCondition = buildDueDateCondition(dueDateFrom, dueDateTo, noDueDate);
  if (dueDateCondition) {
    conditions.push(dueDateCondition);
  }

  const labelConditions: SQL[] = [];
  if (labelNames.length > 0) {
    const isAskedFor = sql`lower(${label.name}) in (select lower(value) from json_each(${JSON.stringify(labelNames)}))`;
    labelConditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(taskLabel)
          .innerJoin(label, eq(taskLabel.labelId, label.id))
          .where(and(eq(taskLabel.taskId, task.id), isAskedFor))
      )
    );
  }
  if (noLabel) {
    labelConditions.push(
      notExists(
        db
          .select({ one: sql`1` })
          .from(taskLabel)
          .where(eq(taskLabel.taskId, task.id))
      )
    );
  }
  if (labelConditions.length > 0) {
    const combined = labelConditions.length === 1 ? labelConditions[0] : or(...labelConditions);
    if (combined) {
      conditions.push(combined);
    }
  }

  if (cursor) {
    const sep = cursor.indexOf("|");
    if (sep !== -1) {
      const ts = parseInt(cursor.slice(0, sep), 10);
      const id = cursor.slice(sep + 1);
      if (!isNaN(ts) && id) {
        conditions.push(
          sql`(COALESCE(${task.dueDate}, ${DUE_DATE_SENTINEL}) > ${ts} OR (COALESCE(${task.dueDate}, ${DUE_DATE_SENTINEL}) = ${ts} AND ${task.id} > ${id}))`
        );
      }
    }
  }

  const tasks = await db
    .select({
      id: task.id,
      title: task.title,
      completed: task.completed,
      priority: task.priority,
      dueDate: task.dueDate,
      projectId: task.projectId,
      projectName: project.name,
      taskGroupId: task.taskGroupId,
      taskGroupName: taskGroup.name,
      createdAt: task.createdAt,
    })
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
    .where(and(...conditions))
    .orderBy(asc(sql`COALESCE(${task.dueDate}, ${DUE_DATE_SENTINEL})`), asc(task.id))
    .limit(limit);

  let nextCursor: string | null = null;
  if (tasks.length >= limit) {
    const last = tasks[tasks.length - 1];
    const effectiveTs = last.dueDate
      ? Math.floor(last.dueDate.getTime() / 1000)
      : DUE_DATE_SENTINEL;
    nextCursor = `${effectiveTs}|${last.id}`;
  }

  return c.json({ tasks, nextCursor });
}
