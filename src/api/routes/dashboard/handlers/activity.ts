import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { apiToken } from "../../../../db/schema/api-token";
import { user as userTable } from "../../../../db/schema/auth";
import { project } from "../../../../db/schema/project";
import { task, taskActivity } from "../../../../db/schema/task";
import type { AppEnv } from "../../../env";
import {
  compoundCursorCondition,
  computeCompoundNextCursor,
  parseCompoundCursor,
  parseCursorParams,
} from "../../../lib/pagination";
import { requireParam } from "../../../lib/params";
import { visibleProjectsFilter } from "../../../middleware/authorize";

export async function projectActivity(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");

  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 15, maxLimit: 50 });

  const conditions = [eq(task.projectId, projectId)];

  const compound = parseCompoundCursor(cursor);
  if (compound) {
    conditions.push(
      compoundCursorCondition(compound, taskActivity.createdAt, taskActivity.id, "desc")
    );
  }

  const activities = await db
    .select({
      id: taskActivity.id,
      taskId: taskActivity.taskId,
      taskTitle: task.title,
      actorId: taskActivity.actorId,
      actorName: userTable.name,
      actorImage: userTable.image,
      action: taskActivity.action,
      field: taskActivity.field,
      oldValue: taskActivity.oldValue,
      newValue: taskActivity.newValue,
      createdAt: taskActivity.createdAt,
      apiTokenId: taskActivity.apiTokenId,
      tokenName: apiToken.name,
    })
    .from(taskActivity)
    .innerJoin(task, eq(taskActivity.taskId, task.id))
    .leftJoin(userTable, eq(taskActivity.actorId, userTable.id))
    .leftJoin(apiToken, eq(taskActivity.apiTokenId, apiToken.id))
    .where(and(...conditions))
    .orderBy(desc(taskActivity.createdAt), desc(taskActivity.id))
    .limit(limit);

  const nextCursor = computeCompoundNextCursor(
    activities,
    limit,
    (a) => a.createdAt,
    (a) => a.id
  );

  return c.json({ activities, nextCursor });
}

export async function workspaceActivity(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 15, maxLimit: 50 });

  const compound = parseCompoundCursor(cursor);

  const activities = await db
    .select({
      id: taskActivity.id,
      taskId: taskActivity.taskId,
      taskTitle: task.title,
      projectId: project.id,
      projectName: project.name,
      actorId: taskActivity.actorId,
      actorName: userTable.name,
      actorImage: userTable.image,
      action: taskActivity.action,
      field: taskActivity.field,
      oldValue: taskActivity.oldValue,
      newValue: taskActivity.newValue,
      createdAt: taskActivity.createdAt,
      apiTokenId: taskActivity.apiTokenId,
      tokenName: apiToken.name,
    })
    .from(taskActivity)
    .innerJoin(task, eq(taskActivity.taskId, task.id))
    .innerJoin(project, eq(task.projectId, project.id))
    .leftJoin(userTable, eq(taskActivity.actorId, userTable.id))
    .leftJoin(apiToken, eq(taskActivity.apiTokenId, apiToken.id))
    .where(
      and(
        eq(project.workspaceId, workspaceId),
        visibleProjectsFilter(c, project.id),
        compound
          ? compoundCursorCondition(compound, taskActivity.createdAt, taskActivity.id, "desc")
          : undefined
      )
    )
    .orderBy(desc(taskActivity.createdAt), desc(taskActivity.id))
    .limit(limit);

  const nextCursor = computeCompoundNextCursor(
    activities,
    limit,
    (a) => a.createdAt,
    (a) => a.id
  );

  return c.json({ activities, nextCursor });
}
