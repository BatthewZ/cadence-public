import { and, asc, count, desc, eq, exists, max, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import { project } from "../../../db/schema/project";
import { task, taskGroup } from "../../../db/schema/task";
import { generateKeyBetween } from "../../../shared/lib/fractional-index";
import {
  createTaskGroupSchema,
  reorderTaskGroupSchema,
  updateTaskGroupSchema,
  workspaceTaskGroupsQuerySchema,
} from "../../../shared/schemas/task-group";
import type { AppEnv } from "../../env";
import { currentProjectAccess, inIdList } from "../../lib/access";
import { clientIdConflict } from "../../lib/client-id";
import { errorResponse } from "../../lib/error-response";
import { requireParam } from "../../lib/params";
import {
  nextSiblingPosition,
  retryOnPositionConflict,
  writeClientPosition,
} from "../../lib/position-conflict";
import { validJson, validQuery } from "../../lib/validated";
import { visibleProjectsFilter } from "../../middleware/authorize";

export async function createTaskGroup(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, createTaskGroupSchema);

  const idConflict = await clientIdConflict(c, taskGroup, body.id);
  if (idConflict) return idConflict;

  const id = body.id ?? crypto.randomUUID();
  const now = new Date();

  const newGroup = await retryOnPositionConflict(async () => {
    const [lastGroup] = await db
      .select({ position: taskGroup.position })
      .from(taskGroup)
      .where(eq(taskGroup.projectId, projectId))
      .orderBy(desc(taskGroup.position))
      .limit(1);

    const position = generateKeyBetween(lastGroup?.position ?? null, null);

    const row = {
      id,
      projectId,
      name: body.name,
      color: body.color ?? null,
      isCompletionGroup: false,
      position,
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(taskGroup).values(row);
    return row;
  });

  return c.json({ taskGroup: newGroup }, 201);
}

export async function listWorkspaceTaskGroups(c: Context<AppEnv>) {
  const workspaceId = requireParam(c, "workspaceId");
  const { projectIds } = validQuery(c, workspaceTaskGroupsQuerySchema);

  const taskGroups = await c
    .get("db")
    .select({
      id: taskGroup.id,
      name: taskGroup.name,
      color: taskGroup.color,
      isCompletionGroup: taskGroup.isCompletionGroup,
      position: taskGroup.position,
      projectId: taskGroup.projectId,
      projectName: project.name,
    })
    .from(taskGroup)
    .innerJoin(project, eq(project.id, taskGroup.projectId))
    .where(
      and(
        eq(project.workspaceId, workspaceId),
        inIdList(project.id, projectIds),
        visibleProjectsFilter(c, project.id)
      )
    )
    .orderBy(asc(taskGroup.projectId), asc(taskGroup.position), asc(taskGroup.id));

  return c.json({ taskGroups });
}

export async function listTaskGroups(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");

  const [groups, taskCounts] = await db.batch([
    db
      .select()
      .from(taskGroup)
      .where(eq(taskGroup.projectId, projectId))
      .orderBy(asc(taskGroup.position), asc(taskGroup.id)),
    db
      .select({ taskGroupId: task.taskGroupId, count: count() })
      .from(task)
      .where(eq(task.projectId, projectId))
      .groupBy(task.taskGroupId),
  ] as const);

  const taskCountMap = new Map(taskCounts.map((tc) => [tc.taskGroupId, tc.count]));

  const enrichedGroups = groups.map((g) => ({
    ...g,
    taskCount: taskCountMap.get(g.id) ?? 0,
  }));

  return c.json({ taskGroups: enrichedGroups });
}

export async function updateTaskGroup(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskGroupId = requireParam(c, "taskGroupId");
  const body = validJson(c, updateTaskGroupSchema);

  const now = new Date();

  const updateData: Record<string, unknown> = { updatedAt: now };
  if (body.name !== undefined) updateData.name = body.name;
  if (body.color !== undefined) updateData.color = body.color;
  if (body.isCompletionGroup !== undefined) updateData.isCompletionGroup = body.isCompletionGroup;

  const [updated] = await db
    .update(taskGroup)
    .set(updateData)
    .where(eq(taskGroup.id, taskGroupId))
    .returning();

  return c.json({ taskGroup: updated });
}

function positionsAfterLastTaskOf(db: Database, sourceGroupId: string, targetGroupId: string) {
  const lastTargetPosition = db
    .select({ position: max(task.position) })
    .from(task)
    .where(eq(task.taskGroupId, targetGroupId));
  const rank = sql`row_number() over (order by ${task.position}, ${task.id})`;

  return db
    .select({
      taskId: task.id,
      newPosition:
        sql<string>`coalesce((${lastTargetPosition}), '') || 'V' || printf('%06d', ${rank})`.as(
          "newPosition"
        ),
    })
    .from(task)
    .where(eq(task.taskGroupId, sourceGroupId))
    .as("moved");
}

export async function deleteTaskGroup(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskGroupId = requireParam(c, "taskGroupId");
  const targetGroupId = c.req.query("targetGroupId");

  if (!targetGroupId) {
    return errorResponse(c, "targetGroupId query parameter is required to reassign tasks", 400);
  }

  if (targetGroupId === taskGroupId) {
    return errorResponse(c, "targetGroupId must be different from the group being deleted", 400);
  }

  const targetInProject = db
    .select({ id: taskGroup.id })
    .from(taskGroup)
    .where(
      and(
        eq(taskGroup.id, targetGroupId),
        eq(taskGroup.projectId, currentProjectAccess(c).project.id)
      )
    );
  const moved = positionsAfterLastTaskOf(db, taskGroupId, targetGroupId);

  const [targets] = await db.batch([
    targetInProject,
    db
      .update(task)
      .set({
        taskGroupId: targetGroupId,
        position: sql`${moved.newPosition}`,
        updatedAt: new Date(),
      })
      .from(moved)
      .where(and(eq(task.id, moved.taskId), exists(targetInProject))),
    db.delete(taskGroup).where(and(eq(taskGroup.id, taskGroupId), exists(targetInProject))),
  ] as const);

  if (targets.length === 0) {
    return errorResponse(c, "Target group not found in this project", 404);
  }

  return c.json({ ok: true });
}

export async function reorderTaskGroup(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskGroupId = requireParam(c, "taskGroupId");
  const body = validJson(c, reorderTaskGroupSchema);

  const now = new Date();

  const [updated] = await writeClientPosition(
    body.position,
    nextSiblingPosition(
      db,
      taskGroup,
      eq(taskGroup.projectId, currentProjectAccess(c).project.id),
      taskGroupId
    ),
    (position) =>
      db
        .update(taskGroup)
        .set({ position, updatedAt: now })
        .where(eq(taskGroup.id, taskGroupId))
        .returning()
  );

  return c.json({ taskGroup: updated });
}
