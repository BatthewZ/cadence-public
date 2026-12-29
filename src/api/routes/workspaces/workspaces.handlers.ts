import { and, count, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import { apiToken } from "../../../db/schema/api-token";
import { user as userTable } from "../../../db/schema/auth";
import { calendarFeedToken } from "../../../db/schema/calendar-feed-token";
import { project, projectMember } from "../../../db/schema/project";
import { task } from "../../../db/schema/task";
import { team, teamMember } from "../../../db/schema/team";
import { workspace, workspaceMember } from "../../../db/schema/workspace";
import {
  createWorkspaceSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from "../../../shared/schemas/workspace";
import type { WorkspaceRole } from "../../../shared/types/roles";
import { resolveWorkspacePolicy } from "../../../shared/types/workspace-policy";
import type { AppEnv } from "../../env";
import { errorResponse, throwWithContext } from "../../lib/error-response";
import { requireParam, requireParams } from "../../lib/params";
import { isUniqueConstraintViolation } from "../../lib/position-conflict";
import { validJson } from "../../lib/validated";
import { buildMemberEventData, dispatchWebhook, resolveUser } from "../../lib/webhook-payloads";
import { mayGrantAdmin, outranks } from "../../lib/workspace-roles";
import {
  enforceTokenWorkspaceWideAccess,
  tokenWorkspaceScopeFilter,
} from "../../middleware/authorize";

const DUPLICATE_SLUG_ERROR = "You already have a workspace with that URL";

export async function createWorkspace(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const body = validJson(c, createWorkspaceSchema);

  const id = crypto.randomUUID();
  const now = new Date();

  const newWorkspace = {
    id,
    name: body.name,
    slug: body.slug,
    description: body.description ?? null,
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.batch([
      db.insert(workspace).values(newWorkspace),
      db.insert(workspaceMember).values({
        id: crypto.randomUUID(),
        workspaceId: id,
        userId: user.id,
        role: "owner",
        joinedAt: now,
      }),
    ] as const);
  } catch (error) {
    if (isUniqueConstraintViolation(error)) {
      return errorResponse(c, DUPLICATE_SLUG_ERROR, 409);
    }
    throwWithContext(error, "createWorkspace");
  }

  return c.json({ workspace: newWorkspace }, 201);
}

export async function listWorkspaces(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;

  const workspaceBinding = tokenWorkspaceScopeFilter(c, workspaceMember.workspaceId);

  const [results, memberCounts] = await db.batch([
    db
      .select({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        description: workspace.description,
        ownerId: workspace.ownerId,
        createdAt: workspace.createdAt,
        updatedAt: workspace.updatedAt,
        theme: workspace.theme,
        role: workspaceMember.role,
      })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspaceMember.workspaceId, workspace.id))
      .where(and(eq(workspaceMember.userId, user.id), workspaceBinding)),
    db
      .select({
        workspaceId: workspaceMember.workspaceId,
        count: count(),
      })
      .from(workspaceMember)
      .where(
        sql`${workspaceMember.workspaceId} IN (SELECT ${workspaceMember.workspaceId} FROM ${workspaceMember} WHERE ${workspaceMember.userId} = ${user.id})`
      )
      .groupBy(workspaceMember.workspaceId),
  ] as const);

  if (results.length === 0) {
    return c.json({ workspaces: [] });
  }

  const memberCountMap = new Map(memberCounts.map((mc) => [mc.workspaceId, mc.count]));

  const workspaces = results.map((r) => ({
    ...r,
    memberCount: memberCountMap.get(r.id) ?? 0,
  }));

  return c.json({ workspaces });
}

export async function getWorkspace(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");

  const [workspaceResult, memberCountResult] = await db.batch([
    db.select().from(workspace).where(eq(workspace.id, workspaceId)).limit(1),
    db
      .select({ count: count() })
      .from(workspaceMember)
      .where(eq(workspaceMember.workspaceId, workspaceId)),
  ] as const);

  const found = workspaceResult[0];
  if (!found) {
    return errorResponse(c, "Workspace not found", 404);
  }

  return c.json({
    workspace: {
      ...found,
      policy: resolveWorkspacePolicy(found.policy),
      memberCount: memberCountResult[0].count,
    },
  });
}

export async function updateWorkspace(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const body = validJson(c, updateWorkspaceSchema);

  const now = new Date();

  const { policy: policyPatch, ...scalarFields } = body;

  let updated: typeof workspace.$inferSelect | undefined;

  try {
    const [row] = await db
      .update(workspace)
      .set({
        ...scalarFields,
        ...(policyPatch
          ? {
              policy: sql`json_patch(coalesce(${workspace.policy}, '{}'), ${JSON.stringify(policyPatch)})`,
            }
          : {}),
        updatedAt: now,
      })
      .where(eq(workspace.id, workspaceId))
      .returning();
    updated = row;
  } catch (error) {
    if (isUniqueConstraintViolation(error)) {
      return errorResponse(c, DUPLICATE_SLUG_ERROR, 409);
    }
    throwWithContext(error, "updateWorkspace");
  }

  if (!updated) {
    return errorResponse(c, "Workspace not found", 404);
  }

  return c.json({
    workspace: { ...updated, policy: resolveWorkspacePolicy(updated.policy) },
  });
}

export async function deleteWorkspace(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");

  const denied = enforceTokenWorkspaceWideAccess(c);
  if (denied) return denied;

  const projectIds = db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.workspaceId, workspaceId));

  await db.batch([
    db.delete(task).where(inArray(task.projectId, projectIds)),
    db.delete(workspace).where(eq(workspace.id, workspaceId)),
  ] as const);

  return c.json({ ok: true });
}

export async function listMembers(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");

  const rows = await db
    .select({
      memberId: workspaceMember.id,
      userId: workspaceMember.userId,
      role: workspaceMember.role,
      joinedAt: workspaceMember.joinedAt,
      userName: userTable.name,
      userEmail: userTable.email,
      userImage: userTable.image,
    })
    .from(workspaceMember)
    .innerJoin(userTable, eq(workspaceMember.userId, userTable.id))
    .where(eq(workspaceMember.workspaceId, workspaceId));

  const members = rows.map((r) => ({
    id: r.memberId,
    userId: r.userId,
    role: r.role,
    joinedAt: r.joinedAt,
    user: {
      id: r.userId,
      name: r.userName,
      email: r.userEmail,
      image: r.userImage,
    },
  }));

  return c.json({ members });
}

async function loadActorAndTarget(
  db: Database,
  workspaceId: string,
  actorUserId: string,
  targetUserId: string
): Promise<{
  actor: { userId: string; role: WorkspaceRole } | undefined;
  target: { userId: string; role: WorkspaceRole } | undefined;
}> {
  const rows = await db
    .select({ userId: workspaceMember.userId, role: workspaceMember.role })
    .from(workspaceMember)
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        inArray(workspaceMember.userId, [actorUserId, targetUserId])
      )
    );

  return {
    actor: rows.find((r) => r.userId === actorUserId),
    target: rows.find((r) => r.userId === targetUserId),
  };
}

function memberHasRole(db: Database, workspaceId: string, userId: string, role: WorkspaceRole) {
  return exists(
    db
      .select({ ok: sql`1` })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, userId),
          eq(workspaceMember.role, role)
        )
      )
  );
}

export async function updateMemberRole(c: Context<AppEnv>) {
  const db = c.get("db");
  const { workspaceId, userId: targetUserId } = requireParams(c, "workspaceId", "userId");
  const { role } = validJson(c, updateMemberRoleSchema);
  const actingUser = c.get("user")!;

  const { actor, target } = await loadActorAndTarget(db, workspaceId, actingUser.id, targetUserId);

  if (!actor) {
    return errorResponse(c, "Forbidden", 403);
  }

  if (!target) {
    return errorResponse(c, "Member not found", 404);
  }

  if (target.role === "owner") {
    return errorResponse(c, "Cannot change the owner's role", 403);
  }

  if (!outranks(actor, target)) {
    return errorResponse(
      c,
      target.role === "admin"
        ? "Only the workspace owner can change an admin's role"
        : "You do not have permission to change this member's role",
      403
    );
  }

  if (role === "admin" && !mayGrantAdmin(actor)) {
    return errorResponse(c, "Only the workspace owner can grant the admin role", 403);
  }

  const oldRole = target.role;

  const [, [updated]] = await db.batch([
    db
      .update(workspace)
      .set({ updatedAt: new Date() })
      .where(
        and(eq(workspace.id, workspaceId), memberHasRole(db, workspaceId, targetUserId, oldRole))
      ),
    db
      .update(workspaceMember)
      .set({ role })
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, targetUserId),
          eq(workspaceMember.role, oldRole)
        )
      )
      .returning(),
  ] as const);

  if (!updated) {
    return errorResponse(
      c,
      "This member's role changed while you were editing. Please retry.",
      409
    );
  }

  if (oldRole === role) return c.json({ member: updated });

  const roleChangedUser = await resolveUser(db, targetUserId);
  dispatchWebhook(c, { workspaceId }, [
    {
      event: "workspace.member_role_changed",
      data: buildMemberEventData({ userId: targetUserId, workspaceId }, role, roleChangedUser),
      changes: { role: { from: oldRole, to: role } },
    },
  ]);

  return c.json({ member: updated });
}

export async function removeMember(c: Context<AppEnv>) {
  const db = c.get("db");
  const { workspaceId, userId: targetUserId } = requireParams(c, "workspaceId", "userId");
  const currentUser = c.get("user")!;

  const denied = enforceTokenWorkspaceWideAccess(c);
  if (denied) return denied;

  const { actor, target } = await loadActorAndTarget(db, workspaceId, currentUser.id, targetUserId);

  if (!actor) {
    return errorResponse(c, "Forbidden", 403);
  }

  if (!target) {
    return errorResponse(c, "Member not found", 404);
  }

  if (targetUserId === currentUser.id) {
    return errorResponse(c, "Cannot remove yourself from the workspace", 400);
  }

  if (target.role === "owner") {
    return errorResponse(c, "Cannot remove the workspace owner", 403);
  }

  if (!outranks(actor, target)) {
    return errorResponse(
      c,
      target.role === "admin"
        ? "Only the workspace owner can remove an admin"
        : "You do not have permission to remove this member",
      403
    );
  }

  const workspaceProjectIds = db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.workspaceId, workspaceId));

  const workspaceTeamIds = db
    .select({ id: team.id })
    .from(team)
    .where(eq(team.workspaceId, workspaceId));

  const roleUnchanged = memberHasRole(db, workspaceId, targetUserId, target.role);

  const now = new Date();
  const [, , , , , removedRows] = await db.batch([
    db
      .delete(projectMember)
      .where(
        and(
          eq(projectMember.userId, targetUserId),
          inArray(projectMember.projectId, workspaceProjectIds),
          roleUnchanged
        )
      ),
    db
      .delete(teamMember)
      .where(
        and(
          eq(teamMember.userId, targetUserId),
          inArray(teamMember.teamId, workspaceTeamIds),
          roleUnchanged
        )
      ),
    db
      .update(apiToken)
      .set({ revokedAt: now })
      .where(
        and(
          eq(apiToken.userId, targetUserId),
          eq(apiToken.workspaceId, workspaceId),
          isNull(apiToken.revokedAt),
          roleUnchanged
        )
      ),
    db
      .delete(calendarFeedToken)
      .where(
        and(
          eq(calendarFeedToken.userId, targetUserId),
          eq(calendarFeedToken.workspaceId, workspaceId),
          roleUnchanged
        )
      ),
    db
      .update(workspace)
      .set({ updatedAt: now })
      .where(and(eq(workspace.id, workspaceId), roleUnchanged)),
    db
      .delete(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, targetUserId),
          eq(workspaceMember.role, target.role)
        )
      )
      .returning({ id: workspaceMember.id }),
  ] as const);

  if (removedRows.length === 0) {
    return errorResponse(
      c,
      "This member's role changed while you were removing them. Please retry.",
      409
    );
  }

  const removedUser = await resolveUser(db, targetUserId);
  dispatchWebhook(c, { workspaceId }, [
    {
      event: "workspace.member_removed",
      data: buildMemberEventData({ userId: targetUserId, workspaceId }, target.role, removedUser),
    },
  ]);

  return c.json({ ok: true });
}
