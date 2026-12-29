import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import type { CompleteRow } from "../../../db/complete-row";
import { user as userTable } from "../../../db/schema/auth";
import { label } from "../../../db/schema/label";
import { project, projectMember } from "../../../db/schema/project";
import { task, taskGroup } from "../../../db/schema/task";
import { webhook } from "../../../db/schema/webhook";
import { workspaceMember } from "../../../db/schema/workspace";
import { generateKeyBetween, generateNKeysBetween } from "../../../shared/lib/fractional-index";
import {
  addProjectMemberSchema,
  createProjectSchema,
  duplicateProjectSchema,
  reorderProjectSchema,
  updateProjectMemberRoleSchema,
  updateProjectSchema,
} from "../../../shared/schemas/project";
import type { AppEnv } from "../../env";
import { inIdList } from "../../lib/access";
import type { CoverSourceUpdate } from "../../lib/cover-image";
import {
  handleApplyUnsplashCover,
  handleDeleteCover,
  handleUploadCover,
} from "../../lib/cover-image";
import { insertStatements, runBatches } from "../../lib/d1-limits";
import { deferWork } from "../../lib/defer";
import { errorResponse } from "../../lib/error-response";
import { createNotification } from "../../lib/notifications";
import { requireParam, requireParams } from "../../lib/params";
import { validJson } from "../../lib/validated";
import {
  buildMemberEventData,
  buildProjectEventData,
  computeChanges,
  dispatchWebhook,
  resolveUser,
  type WebhookEventDescriptor,
} from "../../lib/webhook-payloads";
import { visibleProjectsFilter } from "../../middleware/authorize";

async function selectWorkspaceMemberIds(
  db: Database,
  workspaceId: string,
  userIds: string[]
): Promise<Set<string>> {
  const rows = await db
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(
      and(eq(workspaceMember.workspaceId, workspaceId), inIdList(workspaceMember.userId, userIds))
    );
  return new Set(rows.map((r) => r.userId));
}

const projectPositionOrder = [
  sql`CASE WHEN ${project.position} IS NULL THEN 1 ELSE 0 END`,
  asc(project.position),
  asc(project.createdAt),
] as const;

async function getNextProjectPosition(db: Database, workspaceId: string): Promise<string> {
  const [last] = await db
    .select({ position: project.position })
    .from(project)
    .where(eq(project.workspaceId, workspaceId))
    .orderBy(desc(project.position))
    .limit(1);
  return generateKeyBetween(last?.position ?? null, null);
}

export async function createProject(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");
  const body = validJson(c, createProjectSchema);

  const db = c.get("db");
  const now = new Date();
  const projectId = crypto.randomUUID();

  const position = await getNextProjectPosition(db, workspaceId);

  const newProject = {
    id: projectId,
    workspaceId,
    name: body.name,
    description: body.description ?? null,
    icon: body.icon ?? null,
    status: body.status ?? "active",
    budget: body.budget ?? null,
    theme: body.theme ?? null,
    autoAssignCreator: body.autoAssignCreator ?? false,
    position,
    createdAt: now,
    updatedAt: now,
  };

  const defaultGroups = [
    { name: "To Do", position: "a0", isCompletionGroup: false },
    { name: "In Progress", position: "a1", isCompletionGroup: false },
    { name: "Done", position: "a2", isCompletionGroup: true },
  ];

  await db.batch([
    db.insert(project).values(newProject),
    db.insert(projectMember).values({
      id: crypto.randomUUID(),
      projectId,
      userId: user.id,
      role: "admin",
      addedAt: now,
    }),
    db.insert(taskGroup).values(
      defaultGroups.map((g) => ({
        id: crypto.randomUUID(),
        projectId,
        name: g.name,
        position: g.position,
        isCompletionGroup: g.isCompletionGroup,
        createdAt: now,
        updatedAt: now,
      }))
    ),
  ] as const);

  dispatchWebhook(c, { workspaceId, projectId }, [
    {
      event: "project.created",
      data: buildProjectEventData(newProject as Parameters<typeof buildProjectEventData>[0]),
    },
  ]);

  return c.json({ project: newProject }, 201);
}

export async function listProjects(c: Context<AppEnv>) {
  const workspaceId = requireParam(c, "workspaceId");
  const db = c.get("db");

  const projects = await db
    .select()
    .from(project)
    .where(and(eq(project.workspaceId, workspaceId), visibleProjectsFilter(c, project.id)))
    .orderBy(...projectPositionOrder);

  const unpositioned = projects.filter((p) => !p.position);
  if (unpositioned.length > 0) {
    const lastPosition = projects.filter((p) => p.position).at(-1)?.position ?? null;
    const newPositions = generateNKeysBetween(lastPosition, null, unpositioned.length);
    await runBatches(
      db,
      unpositioned.map((p, i) =>
        db.update(project).set({ position: newPositions[i] }).where(eq(project.id, p.id))
      )
    );
    for (const [i, p] of unpositioned.entries()) {
      p.position = newPositions[i];
    }
  }

  const projectIds = projects.map((p) => p.id);
  const [memberCounts, taskGroupCounts] = await db.batch([
    db
      .select({ projectId: projectMember.projectId, count: count() })
      .from(projectMember)
      .where(inIdList(projectMember.projectId, projectIds))
      .groupBy(projectMember.projectId),
    db
      .select({ projectId: taskGroup.projectId, count: count() })
      .from(taskGroup)
      .where(inIdList(taskGroup.projectId, projectIds))
      .groupBy(taskGroup.projectId),
  ]);

  const memberCountByProject = new Map(memberCounts.map((m) => [m.projectId, m.count]));
  const taskGroupCountByProject = new Map(taskGroupCounts.map((g) => [g.projectId, g.count]));

  return c.json({
    projects: projects.map((p) => ({
      ...p,
      memberCount: memberCountByProject.get(p.id) ?? 0,
      taskGroupCount: taskGroupCountByProject.get(p.id) ?? 0,
    })),
  });
}

export async function getProject(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  const db = c.get("db");

  const [found] = await db.select().from(project).where(eq(project.id, projectId)).limit(1);

  if (!found) {
    return errorResponse(c, "Project not found", 404);
  }

  return c.json({ project: found });
}

export async function updateProject(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, updateProjectSchema);

  const db = c.get("db");
  const now = new Date();

  const [beforeUpdate] = await db.select().from(project).where(eq(project.id, projectId)).limit(1);
  if (!beforeUpdate) {
    return errorResponse(c, "Project not found", 404);
  }

  const updateData = {
    updatedAt: now,
    ...(body.name !== undefined && { name: body.name }),
    ...(body.description !== undefined && { description: body.description }),
    ...(body.status !== undefined && { status: body.status }),
    ...(body.icon !== undefined && { icon: body.icon }),
    ...(body.coverImagePosition !== undefined && { coverImagePosition: body.coverImagePosition }),
    ...(body.theme !== undefined && { theme: body.theme }),
    ...(body.budget !== undefined && { budget: body.budget }),
    ...(body.autoAssignCreator !== undefined && { autoAssignCreator: body.autoAssignCreator }),
  };

  const saveProject = db
    .update(project)
    .set(updateData)
    .where(eq(project.id, projectId))
    .returning();
  const isArchiving = beforeUpdate.status !== "archived" && body.status === "archived";
  const [[updated]] = await db.batch(
    isArchiving
      ? [saveProject, db.delete(webhook).where(eq(webhook.projectId, projectId))]
      : [saveProject]
  );

  if (!updated) {
    return errorResponse(c, "Project not found", 404);
  }

  const data = buildProjectEventData(updated);
  const changes = computeChanges(beforeUpdate, updated, [
    "name",
    "description",
    "status",
    "icon",
    "budget",
    "autoAssignCreator",
  ]);
  const webhookEvents: WebhookEventDescriptor[] = [{ event: "project.updated", data, changes }];
  if (isArchiving) webhookEvents.push({ event: "project.archived", data });
  dispatchWebhook(c, { workspaceId: updated.workspaceId, projectId }, webhookEvents);

  return c.json({ project: updated });
}

export async function deleteProject(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  const db = c.get("db");

  const [found] = await db.select().from(project).where(eq(project.id, projectId)).limit(1);

  if (!found) {
    return errorResponse(c, "Project not found", 404);
  }

  await db.batch([
    db.delete(task).where(eq(task.projectId, projectId)),
    db.delete(project).where(eq(project.id, projectId)),
  ] as const);

  dispatchWebhook(c, { workspaceId: found.workspaceId, projectId }, [
    { event: "project.deleted", data: buildProjectEventData(found) },
  ]);

  return c.json({ ok: true });
}

export async function reorderProject(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, reorderProjectSchema);
  const now = new Date();

  const [updated] = await db
    .update(project)
    .set({ position: body.position, updatedAt: now })
    .where(eq(project.id, projectId))
    .returning();

  if (!updated) {
    return errorResponse(c, "Project not found", 404);
  }

  return c.json({ project: updated });
}

export async function duplicateProject(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, duplicateProjectSchema);
  const db = c.get("db");

  const [sourceResult, sourceGroups, sourceLabels, sourceMembers] = await db.batch([
    db.select().from(project).where(eq(project.id, projectId)).limit(1),
    db.select().from(taskGroup).where(eq(taskGroup.projectId, projectId)),
    db.select().from(label).where(eq(label.projectId, projectId)),
    db.select().from(projectMember).where(eq(projectMember.projectId, projectId)),
  ] as const);

  const source = sourceResult[0];
  if (!source) {
    return errorResponse(c, "Project not found", 404);
  }

  const now = new Date();
  const newProjectId = crypto.randomUUID();

  const dupPosition = await getNextProjectPosition(db, source.workspaceId);

  const suffix = " (copy)";
  const maxBaseLength = 100 - suffix.length;
  const baseName =
    source.name.length > maxBaseLength ? source.name.slice(0, maxBaseLength) : source.name;

  const newProject: CompleteRow<typeof project> = {
    id: newProjectId,
    workspaceId: source.workspaceId,
    name: baseName + suffix,
    description: source.description,
    icon: source.icon,
    status: "active",
    budget: source.budget,
    theme: source.theme,
    autoAssignCreator: source.autoAssignCreator,
    coverImageKey: null,
    coverImagePosition: null,
    coverUnsplash: null,
    position: dupPosition,
    createdAt: now,
    updatedAt: now,
  };

  const newMembers: CompleteRow<typeof projectMember>[] = [
    {
      id: crypto.randomUUID(),
      projectId: newProjectId,
      userId: user.id,
      role: "admin",
      addedAt: now,
    },
  ];
  const skippedMemberIds: string[] = [];

  if (body.includeMembers) {
    const workspaceMemberIds = await selectWorkspaceMemberIds(
      db,
      source.workspaceId,
      sourceMembers.map((m) => m.userId)
    );

    for (const m of sourceMembers) {
      if (m.userId === user.id) continue;
      if (!workspaceMemberIds.has(m.userId)) {
        skippedMemberIds.push(m.userId);
        continue;
      }
      newMembers.push({
        id: crypto.randomUUID(),
        projectId: newProjectId,
        userId: m.userId,
        role: m.role,
        addedAt: now,
      });
    }
  }

  const newGroups = sourceGroups.map((g): CompleteRow<typeof taskGroup> => ({
    id: crypto.randomUUID(),
    projectId: newProjectId,
    name: g.name,
    color: g.color,
    isCompletionGroup: g.isCompletionGroup,
    position: g.position,
    createdAt: now,
    updatedAt: now,
  }));

  const newLabels = sourceLabels.map((l): CompleteRow<typeof label> => ({
    id: crypto.randomUUID(),
    projectId: newProjectId,
    name: l.name,
    color: l.color,
    createdAt: now,
  }));

  // Not runBatches: it may commit in parts, leaving half a project.
  await db.batch([
    db.insert(project).values(newProject),
    ...insertStatements(db, projectMember, newMembers),
    ...insertStatements(db, taskGroup, newGroups),
    ...insertStatements(db, label, newLabels),
  ]);

  dispatchWebhook(c, { workspaceId: source.workspaceId, projectId: newProjectId }, [
    { event: "project.created", data: buildProjectEventData(newProject) },
  ]);

  return c.json({ project: newProject, skippedMemberIds }, 201);
}

export async function listMembers(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  const db = c.get("db");

  const members = await db
    .select({
      id: projectMember.id,
      projectId: projectMember.projectId,
      userId: projectMember.userId,
      role: projectMember.role,
      addedAt: projectMember.addedAt,
      user: {
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
        image: userTable.image,
      },
    })
    .from(projectMember)
    .innerJoin(userTable, eq(projectMember.userId, userTable.id))
    .where(eq(projectMember.projectId, projectId));

  return c.json({ members });
}

export async function addMember(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, addProjectMemberSchema);

  const db = c.get("db");

  const [projResult, existingResult] = await db.batch([
    db
      .select({ name: project.name, workspaceId: project.workspaceId })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
    db
      .select()
      .from(projectMember)
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, body.userId)))
      .limit(1),
  ] as const);

  const proj = projResult[0];
  if (!proj) {
    return errorResponse(c, "Project not found", 404);
  }

  const wsMemberIds = await selectWorkspaceMemberIds(db, proj.workspaceId, [body.userId]);

  if (!wsMemberIds.has(body.userId)) {
    return errorResponse(c, "User is not a member of the workspace", 400);
  }
  if (existingResult[0]) {
    return errorResponse(c, "User is already a project member", 409);
  }

  const now = new Date();
  const member = {
    id: crypto.randomUUID(),
    projectId,
    userId: body.userId,
    role: body.role,
    addedAt: now,
  };

  await db.batch([
    db.insert(projectMember).values(member),
    db.update(project).set({ updatedAt: now }).where(eq(project.id, projectId)),
  ] as const);

  deferWork(c, () =>
    createNotification(db, {
      userId: body.userId,
      type: "project_member_added",
      title: `You were added to project "${proj.name}"`,
      actorId: user.id,
      workspaceId: proj.workspaceId,
      projectId,
    })
  );

  const addedUser = await resolveUser(db, body.userId);
  dispatchWebhook(c, { workspaceId: proj.workspaceId, projectId }, [
    {
      event: "project.member_added",
      data: buildMemberEventData({ userId: body.userId, projectId }, body.role, addedUser),
    },
  ]);

  return c.json({ member }, 201);
}

export async function updateMemberRole(c: Context<AppEnv>) {
  const actor = c.get("user")!;
  const { projectId, userId: targetUserId } = requireParams(c, "projectId", "userId");
  const { role } = validJson(c, updateProjectMemberRoleSchema);
  const db = c.get("db");

  if (targetUserId === actor.id) {
    return errorResponse(c, "You cannot change your own project role", 403);
  }

  const [memberResult, projResult] = await db.batch([
    db
      .select()
      .from(projectMember)
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, targetUserId)))
      .limit(1),
    db
      .select({ workspaceId: project.workspaceId })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
  ] as const);

  const member = memberResult[0];

  if (!member) {
    return errorResponse(c, "Member not found", 404);
  }

  const oldRole = member.role;

  if (oldRole === role) {
    return c.json({ member });
  }

  const [updated] = await db
    .update(projectMember)
    .set({ role })
    .where(
      and(
        eq(projectMember.projectId, projectId),
        eq(projectMember.userId, targetUserId),
        eq(projectMember.role, oldRole)
      )
    )
    .returning();

  if (!updated) {
    return errorResponse(
      c,
      "This member's role changed while you were editing. Please retry.",
      409
    );
  }

  await db.update(project).set({ updatedAt: new Date() }).where(eq(project.id, projectId));

  const proj = projResult[0];
  if (proj) {
    const roleChangedUser = await resolveUser(db, targetUserId);
    dispatchWebhook(c, { workspaceId: proj.workspaceId, projectId }, [
      {
        event: "project.member_role_changed",
        data: buildMemberEventData({ userId: targetUserId, projectId }, role, roleChangedUser),
        changes: { role: { from: oldRole, to: role } },
      },
    ]);
  }

  return c.json({ member: updated });
}

export async function removeMember(c: Context<AppEnv>) {
  const { projectId, userId } = requireParams(c, "projectId", "userId");
  const db = c.get("db");

  const [memberResult, projResult] = await db.batch([
    db
      .select()
      .from(projectMember)
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
      .limit(1),
    db
      .select({ workspaceId: project.workspaceId })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
  ] as const);

  const member = memberResult[0];

  if (!member) {
    return errorResponse(c, "Member not found", 404);
  }

  const now = new Date();
  await db.batch([
    db
      .delete(projectMember)
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId))),
    db.update(project).set({ updatedAt: now }).where(eq(project.id, projectId)),
  ] as const);

  const proj = projResult[0];
  if (proj) {
    const removedUser = await resolveUser(db, userId);
    dispatchWebhook(c, { workspaceId: proj.workspaceId, projectId }, [
      {
        event: "project.member_removed",
        data: buildMemberEventData({ userId, projectId }, member.role, removedUser),
      },
    ]);
  }

  return c.json({ ok: true });
}

async function selectProjectCoverEntity(db: Database, projectId: string) {
  const [proj] = await db
    .select({
      id: project.id,
      coverImageKey: project.coverImageKey,
      coverUnsplash: project.coverUnsplash,
    })
    .from(project)
    .where(eq(project.id, projectId))
    .limit(1);
  return proj ?? null;
}

async function writeProjectCover(
  db: Database,
  projectId: string,
  cover: CoverSourceUpdate,
  updatedAt: Date
) {
  await db
    .update(project)
    .set({ ...cover, updatedAt })
    .where(eq(project.id, projectId));
}

export async function uploadProjectCover(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  return handleUploadCover(c, {
    purpose: "project-cover",
    getEntity: (db) => selectProjectCoverEntity(db, projectId),
    setEntityCover: (db, cover, updatedAt) => writeProjectCover(db, projectId, cover, updatedAt),
  });
}

export async function applyProjectUnsplashCover(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  return handleApplyUnsplashCover(c, {
    purpose: "project-cover",
    getEntity: (db) => selectProjectCoverEntity(db, projectId),
    setEntityCover: (db, cover, updatedAt) => writeProjectCover(db, projectId, cover, updatedAt),
  });
}

export async function deleteProjectCover(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  return handleDeleteCover(c, {
    purpose: "project-cover",
    entityLabel: "project",
    getEntity: (db) => selectProjectCoverEntity(db, projectId),
    setEntityCover: (db, cover, updatedAt) => writeProjectCover(db, projectId, cover, updatedAt),
  });
}
