import { eq, inArray, sql } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";

import type { Database } from "../../../db";
import { user as userTable } from "../../../db/schema/auth";
import { invitation } from "../../../db/schema/invitation";
import { label, taskLabel } from "../../../db/schema/label";
import { project, projectMember } from "../../../db/schema/project";
import { comment, subtask, task, taskActivity, taskGroup } from "../../../db/schema/task";
import { taskAttachment } from "../../../db/schema/task-attachment";
import { team, teamMember } from "../../../db/schema/team";
import { upload } from "../../../db/schema/uploads";
import { webhook } from "../../../db/schema/webhook";
import { workspace, workspaceMember } from "../../../db/schema/workspace";
import { recurrenceRuleSchema } from "../../../shared/schemas/task";
import type {
  ExportedActivity,
  ExportedAttachment,
  ExportedComment,
  ExportedCoverImage,
  ExportedLabel,
  ExportedProject,
  ExportedSubtask,
  ExportedTask,
  ExportedTaskGroup,
  ExportedUser,
  WorkspaceExport,
} from "../../../shared/schemas/workspace-export";
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION } from "../../../shared/schemas/workspace-export";
import {
  INVITATION_STATUSES,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
} from "../../../shared/types/roles";
import { THEMES } from "../../../shared/types/theme";
import { WEBHOOK_EVENT_TYPES } from "../../../shared/types/webhook";
import type { AppEnv } from "../../env";
import { recordWorkspaceDataEvent } from "../../lib/audit-log";
import { chunkIds } from "../../lib/d1-limits";
import { errorResponse } from "../../lib/error-response";
import { requireParam } from "../../lib/params";
import { enforceTokenWorkspaceWideAccess } from "../../middleware/authorize";

const taskPriorityValue = z.enum(TASK_PRIORITIES);
const projectStatusValue = z.enum(PROJECT_STATUSES);
const invitationStatusValue = z.enum(INVITATION_STATUSES);
const themeValue = z.enum(THEMES).nullable();
const webhookEventsValue = z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1);

function parseRecurrenceRule(text: string | null): ExportedTask["recurrenceRule"] {
  if (text === null) return null;
  return recurrenceRuleSchema.parse(JSON.parse(text));
}

function buildCoverImage(key: string | null, position: number | null): ExportedCoverImage | null {
  if (key === null) return null;
  return { key, url: `/api/uploads/${key}`, position };
}

type ProjectRow = typeof project.$inferSelect;
type ProjectMemberRow = typeof projectMember.$inferSelect;
type TaskGroupRow = typeof taskGroup.$inferSelect;
type LabelRow = typeof label.$inferSelect;
type TaskRow = typeof task.$inferSelect;
type SubtaskRow = typeof subtask.$inferSelect;
type CommentRow = typeof comment.$inferSelect;
type TaskLabelRow = typeof taskLabel.$inferSelect;
type TaskActivityRow = typeof taskActivity.$inferSelect;
type ExportRowSets = Awaited<ReturnType<typeof selectExportRows>>;
type AttachmentRow = ExportRowSets["attachmentRows"][number];

async function selectExportRows(db: Database, workspaceId: string, includeActivity: boolean) {
  const projectIds = db
    .select({ id: project.id })
    .from(project)
    .where(eq(project.workspaceId, workspaceId));
  const taskIds = db.select({ id: task.id }).from(task).where(inArray(task.projectId, projectIds));
  const teamIds = db.select({ id: team.id }).from(team).where(eq(team.workspaceId, workspaceId));

  const [
    workspaceRows,
    memberRows,
    teamRows,
    teamMemberRows,
    webhookRows,
    invitationRows,
    projectRows,
    projectMemberRows,
    taskGroupRows,
    labelRows,
    taskRows,
    subtaskRows,
    commentRows,
    taskLabelRows,
    attachmentRows,
    activityRows,
  ] = await db.batch([
    db.select().from(workspace).where(eq(workspace.id, workspaceId)).limit(1),
    db
      .select({
        userId: workspaceMember.userId,
        role: workspaceMember.role,
        joinedAt: workspaceMember.joinedAt,
        email: userTable.email,
        name: userTable.name,
      })
      .from(workspaceMember)
      .innerJoin(userTable, eq(workspaceMember.userId, userTable.id))
      .where(eq(workspaceMember.workspaceId, workspaceId)),
    db.select().from(team).where(eq(team.workspaceId, workspaceId)).orderBy(team.createdAt),
    db.select().from(teamMember).where(inArray(teamMember.teamId, teamIds)),
    db
      .select()
      .from(webhook)
      .where(eq(webhook.workspaceId, workspaceId))
      .orderBy(webhook.createdAt),
    db
      .select()
      .from(invitation)
      .where(eq(invitation.workspaceId, workspaceId))
      .orderBy(invitation.createdAt),
    db
      .select()
      .from(project)
      .where(eq(project.workspaceId, workspaceId))
      .orderBy(project.createdAt),
    db.select().from(projectMember).where(inArray(projectMember.projectId, projectIds)),
    db
      .select()
      .from(taskGroup)
      .where(inArray(taskGroup.projectId, projectIds))
      .orderBy(taskGroup.position),
    db.select().from(label).where(inArray(label.projectId, projectIds)).orderBy(label.createdAt),
    db.select().from(task).where(inArray(task.projectId, projectIds)).orderBy(task.position),
    db.select().from(subtask).where(inArray(subtask.taskId, taskIds)).orderBy(subtask.position),
    db.select().from(comment).where(inArray(comment.taskId, taskIds)).orderBy(comment.createdAt),
    db.select().from(taskLabel).where(inArray(taskLabel.taskId, taskIds)),
    db
      .select({
        taskId: taskAttachment.taskId,
        filename: upload.filename,
        mimeType: upload.mimeType,
        size: upload.size,
        key: upload.key,
      })
      .from(taskAttachment)
      .innerJoin(upload, eq(taskAttachment.uploadId, upload.id))
      .where(inArray(taskAttachment.taskId, taskIds))
      .orderBy(taskAttachment.createdAt),
    db
      .select()
      .from(taskActivity)
      .where(includeActivity ? inArray(taskActivity.taskId, taskIds) : sql`false`)
      .orderBy(taskActivity.createdAt),
  ]);

  return {
    workspaceRows,
    memberRows,
    teamRows,
    teamMemberRows,
    webhookRows,
    invitationRows,
    projectRows,
    projectMemberRows,
    taskGroupRows,
    labelRows,
    taskRows,
    subtaskRows,
    commentRows,
    taskLabelRows,
    attachmentRows,
    activityRows,
  };
}

async function buildUserDirectory(db: Database, rows: ExportRowSets): Promise<ExportedUser[]> {
  const memberIds = new Set<string>(rows.memberRows.map((m) => m.userId));

  const referenced = new Set<string>();
  const reference = (id: string | null) => {
    if (id !== null && !memberIds.has(id)) referenced.add(id);
  };

  for (const m of rows.teamMemberRows) reference(m.userId);
  for (const m of rows.projectMemberRows) reference(m.userId);
  for (const t of rows.taskRows) {
    reference(t.assigneeId);
    reference(t.completedBy);
  }
  for (const cm of rows.commentRows) reference(cm.authorId);
  for (const a of rows.activityRows) reference(a.actorId);

  const users: ExportedUser[] = rows.memberRows.map((m) => ({
    ref: m.userId,
    email: m.email,
    name: m.name,
  }));

  for (const ids of chunkIds([...referenced])) {
    const found = await db
      .select({ id: userTable.id, email: userTable.email, name: userTable.name })
      .from(userTable)
      .where(inArray(userTable.id, ids));
    for (const u of found) {
      users.push({ ref: u.id, email: u.email, name: u.name });
    }
  }

  return users;
}

type ExportEnvelopeHead = Omit<WorkspaceExport, "projects">;

function buildEnvelopeHead(
  ws: typeof workspace.$inferSelect,
  rows: ExportRowSets,
  users: ExportedUser[],
  exportedBy: string,
  exportedAt: Date
): ExportEnvelopeHead {
  const teamMembersByTeam = groupBy(rows.teamMemberRows, (m) => m.teamId);

  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    exportedBy,
    workspace: {
      name: ws.name,
      slug: ws.slug,
      description: ws.description,
      theme: themeValue.parse(ws.theme),
    },
    users,
    members: rows.memberRows.map((m) => ({
      userRef: m.userId,
      role: m.role,
      joinedAt: m.joinedAt.toISOString(),
    })),
    teams: rows.teamRows.map((t) => ({
      name: t.name,
      description: t.description,
      members: (teamMembersByTeam.get(t.id) ?? []).map((m) => ({
        userRef: m.userId,
        role: m.role,
      })),
    })),
    webhooks: rows.webhookRows.map((w) => ({
      name: w.name,
      url: w.url,
      events: webhookEventsValue.parse(JSON.parse(w.events)),
      active: w.active,
      projectId: w.projectId,
    })),
    invitations: rows.invitationRows.map((i) => ({
      email: i.email,
      role: i.role,
      status: invitationStatusValue.parse(i.status),
    })),
  };
}

type ProjectBuildContext = {
  includeActivity: boolean;
  membersByProject: Map<string, ProjectMemberRow[]>;
  groupsByProject: Map<string, TaskGroupRow[]>;
  labelsByProject: Map<string, LabelRow[]>;
  tasksByProject: Map<string, TaskRow[]>;
  labelIdsByTask: Map<string, TaskLabelRow[]>;
  subtasksByTask: Map<string, SubtaskRow[]>;
  commentsByTask: Map<string, CommentRow[]>;
  attachmentsByTask: Map<string, AttachmentRow[]>;
  activityByTask: Map<string, TaskActivityRow[]>;
};

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = map.get(k);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(k, [item]);
    }
  }
  return map;
}

function buildProjectContext(rows: ExportRowSets, includeActivity: boolean): ProjectBuildContext {
  return {
    includeActivity,
    membersByProject: groupBy(rows.projectMemberRows, (m) => m.projectId),
    groupsByProject: groupBy(rows.taskGroupRows, (g) => g.projectId),
    labelsByProject: groupBy(rows.labelRows, (l) => l.projectId),
    tasksByProject: groupBy(rows.taskRows, (t) => t.projectId),
    labelIdsByTask: groupBy(rows.taskLabelRows, (tl) => tl.taskId),
    subtasksByTask: groupBy(rows.subtaskRows, (s) => s.taskId),
    commentsByTask: groupBy(rows.commentRows, (c) => c.taskId),
    attachmentsByTask: groupBy(rows.attachmentRows, (a) => a.taskId),
    activityByTask: groupBy(rows.activityRows, (a) => a.taskId),
  };
}

function buildSubtask(row: SubtaskRow): ExportedSubtask {
  return {
    title: row.title,
    completed: row.completed,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
  };
}

function buildComment(row: CommentRow): ExportedComment {
  return {
    body: row.body,
    authorRef: row.authorId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildAttachment(row: AttachmentRow): ExportedAttachment {
  return {
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    key: row.key,
    url: `/api/uploads/${row.key}`,
  };
}

function buildActivity(row: TaskActivityRow): ExportedActivity {
  return {
    actorRef: row.actorId,
    action: row.action,
    field: row.field,
    oldValue: row.oldValue,
    newValue: row.newValue,
    createdAt: row.createdAt.toISOString(),
  };
}

function buildTask(row: TaskRow, ctx: ProjectBuildContext): ExportedTask {
  const base: ExportedTask = {
    id: row.id,
    taskGroupId: row.taskGroupId,
    title: row.title,
    description: row.description,
    assigneeRef: row.assigneeId,
    priority: taskPriorityValue.parse(row.priority),
    completed: row.completed,
    completedAt: row.completedAt === null ? null : row.completedAt.toISOString(),
    completedByRef: row.completedBy,
    startDate: row.startDate === null ? null : row.startDate.toISOString(),
    dueDate: row.dueDate === null ? null : row.dueDate.toISOString(),
    cost: row.cost,
    icon: row.icon,
    coverImage: buildCoverImage(row.coverImageKey, row.coverImagePosition),
    coverUnsplash: row.coverUnsplash,
    recurrenceRule: parseRecurrenceRule(row.recurrenceRule),
    recurrenceParentId: row.recurrenceParentId,
    recurrenceSeriesId: row.recurrenceSeriesId,
    sourceUid: row.sourceUid,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    labelIds: (ctx.labelIdsByTask.get(row.id) ?? []).map((tl) => tl.labelId),
    subtasks: (ctx.subtasksByTask.get(row.id) ?? []).map(buildSubtask),
    comments: (ctx.commentsByTask.get(row.id) ?? []).map(buildComment),
    attachments: (ctx.attachmentsByTask.get(row.id) ?? []).map(buildAttachment),
  };

  if (ctx.includeActivity) {
    base.activity = (ctx.activityByTask.get(row.id) ?? []).map(buildActivity);
  }

  return base;
}

function buildTaskGroup(row: TaskGroupRow): ExportedTaskGroup {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    isCompletionGroup: row.isCompletionGroup,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildLabel(row: LabelRow): ExportedLabel {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.createdAt.toISOString(),
  };
}

function buildProject(row: ProjectRow, ctx: ProjectBuildContext): ExportedProject {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: projectStatusValue.parse(row.status),
    icon: row.icon,
    coverImage: buildCoverImage(row.coverImageKey, row.coverImagePosition),
    coverUnsplash: row.coverUnsplash,
    theme: themeValue.parse(row.theme),
    budget: row.budget,
    autoAssignCreator: row.autoAssignCreator,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    members: (ctx.membersByProject.get(row.id) ?? []).map((m) => ({
      userRef: m.userId,
      role: m.role,
    })),
    taskGroups: (ctx.groupsByProject.get(row.id) ?? []).map(buildTaskGroup),
    labels: (ctx.labelsByProject.get(row.id) ?? []).map(buildLabel),
    tasks: (ctx.tasksByProject.get(row.id) ?? []).map((t) => buildTask(t, ctx)),
  };
}

function buildExportStream(
  head: ExportEnvelopeHead,
  projectBuilders: Array<() => ExportedProject>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const headJson = JSON.stringify(head);
  let emittedHead = false;
  let nextProject = 0;

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!emittedHead) {
        emittedHead = true;
        controller.enqueue(encoder.encode(`${headJson.slice(0, -1)},"projects":[`));
        return;
      }
      const build = projectBuilders[nextProject];
      if (build) {
        const projectJson = JSON.stringify(build());
        controller.enqueue(encoder.encode(nextProject === 0 ? projectJson : `,${projectJson}`));
        nextProject += 1;
        return;
      }
      controller.enqueue(encoder.encode("]}"));
      controller.close();
    },
  });
}

export async function exportWorkspace(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");

  const denied = enforceTokenWorkspaceWideAccess(c);
  if (denied) return denied;

  const includeActivityParam = c.req.query("includeActivity");
  const includeActivity = includeActivityParam === "1" || includeActivityParam === "true";

  const rows = await selectExportRows(db, workspaceId, includeActivity);
  const ws = rows.workspaceRows[0];
  if (!ws) {
    return errorResponse(c, "Workspace not found", 404);
  }

  const users = await buildUserDirectory(db, rows);

  const exportedAt = new Date();
  const head = buildEnvelopeHead(ws, rows, users, user.email, exportedAt);
  const ctx = buildProjectContext(rows, includeActivity);
  const projectBuilders = rows.projectRows.map((p) => () => buildProject(p, ctx));

  recordWorkspaceDataEvent(c, {
    workspaceId,
    actorUserId: user.id,
    action: "export",
    metadata: {
      includeActivity,
      projects: rows.projectRows.length,
      tasks: rows.taskRows.length,
    },
  });

  const datePart = exportedAt.toISOString().slice(0, 10);
  c.header("Content-Type", "application/json; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="${ws.slug}-export-${datePart}.json"`);
  return c.body(buildExportStream(head, projectBuilders));
}
