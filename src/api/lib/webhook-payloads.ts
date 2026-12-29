import { and, eq, isNull, or } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../db";
import { user } from "../../db/schema/auth";
import { invitation } from "../../db/schema/invitation";
import { project } from "../../db/schema/project";
import { task, taskGroup } from "../../db/schema/task";
import { webhook } from "../../db/schema/webhook";
import { workspace } from "../../db/schema/workspace";
import type { WebhookEventType, WebhookPayloadEnvelope } from "../../shared/types/webhook";
import type { AppEnv } from "../env";
import { deferWork } from "./defer";
import { deliverWebhook, type WebhookRow } from "./webhooks";

interface WebhookContext {
  workspace: { id: string; name: string; slug: string };
  project?: { id: string; name: string };
  actor: { id: string; name: string; email: string };
}

interface FetchWebhookContextOpts {
  workspaceId: string;
  projectId?: string;
  actorId: string;
}

type TaskRow = typeof task.$inferSelect;
type ProjectRow = typeof project.$inferSelect;
type InvitationRow = typeof invitation.$inferSelect;

function buildWebhookPayload(
  event: WebhookEventType,
  context: WebhookContext,
  data: Record<string, unknown>,
  changes?: Record<string, { from: unknown; to: unknown }>
): WebhookPayloadEnvelope {
  return {
    id: "",
    event,
    timestamp: new Date().toISOString(),
    workspace: context.workspace,
    project: context.project,
    actor: context.actor,
    data,
    changes,
  };
}

export function computeChanges<T extends Record<string, unknown>>(
  before: T,
  after: T,
  fields: (keyof T & string)[]
): Record<string, { from: unknown; to: unknown }> | undefined {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  let hasChanges = false;

  for (const field of fields) {
    const fromVal = normaliseValue(before[field]);
    const toVal = normaliseValue(after[field]);

    if (fromVal !== toVal) {
      changes[field] = { from: fromVal, to: toVal };
      hasChanges = true;
    }
  }

  return hasChanges ? changes : undefined;
}

function normaliseValue(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

export interface WebhookUser {
  id: string;
  name: string;
  email: string;
}

export interface WebhookTaskGroup {
  id: string;
  name: string;
}

export async function resolveUser(
  db: Database,
  userId: string | null
): Promise<WebhookUser | null> {
  if (!userId) return null;
  const [row] = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row ?? null;
}

async function resolveTaskGroup(
  db: Database,
  groupId: string | null
): Promise<WebhookTaskGroup | null> {
  if (!groupId) return null;
  const [row] = await db
    .select({ id: taskGroup.id, name: taskGroup.name })
    .from(taskGroup)
    .where(eq(taskGroup.id, groupId))
    .limit(1);
  return row ?? null;
}

export interface TaskEventEnrichment {
  assignee?: WebhookUser | null;
  completedByUser?: WebhookUser | null;
  taskGroupInfo?: WebhookTaskGroup | null;
}

export async function resolveTaskEnrichment(
  db: Database,
  taskRow: { assigneeId: string | null; completedBy: string | null; taskGroupId: string }
): Promise<TaskEventEnrichment> {
  const [assignee, completedByUser, taskGroupInfo] = await Promise.all([
    resolveUser(db, taskRow.assigneeId),
    resolveUser(db, taskRow.completedBy),
    resolveTaskGroup(db, taskRow.taskGroupId),
  ]);
  return { assignee, completedByUser, taskGroupInfo };
}

export function buildTaskEventData(
  taskRow: TaskRow,
  enrichment?: TaskEventEnrichment | null
): Record<string, unknown> {
  return {
    id: taskRow.id,
    title: taskRow.title,
    description: taskRow.description,
    projectId: taskRow.projectId,
    taskGroupId: taskRow.taskGroupId,
    taskGroup: enrichment?.taskGroupInfo ?? null,
    assigneeId: taskRow.assigneeId,
    assignee: enrichment?.assignee ?? null,
    priority: taskRow.priority,
    startDate: taskRow.startDate?.toISOString() ?? null,
    dueDate: taskRow.dueDate?.toISOString() ?? null,
    cost: taskRow.cost,
    completed: taskRow.completed,
    completedAt: taskRow.completedAt?.toISOString() ?? null,
    completedBy: taskRow.completedBy,
    completedByUser: enrichment?.completedByUser ?? null,
    position: taskRow.position,
    icon: taskRow.icon,
    recurrenceRule: taskRow.recurrenceRule ?? null,
    recurrenceParentId: taskRow.recurrenceParentId ?? null,
    recurrenceSeriesId: taskRow.recurrenceSeriesId ?? null,
    sourceUid: taskRow.sourceUid ?? null,
    createdAt: taskRow.createdAt.toISOString(),
    updatedAt: taskRow.updatedAt.toISOString(),
  };
}

export function buildProjectEventData(projectRow: ProjectRow): Record<string, unknown> {
  return {
    id: projectRow.id,
    workspaceId: projectRow.workspaceId,
    name: projectRow.name,
    description: projectRow.description,
    status: projectRow.status,
    icon: projectRow.icon,
    budget: projectRow.budget,
    createdAt: projectRow.createdAt.toISOString(),
    updatedAt: projectRow.updatedAt.toISOString(),
  };
}

export function buildInvitationEventData(invitationRow: InvitationRow): Record<string, unknown> {
  return {
    id: invitationRow.id,
    workspaceId: invitationRow.workspaceId,
    email: invitationRow.email,
    role: invitationRow.role,
    status: invitationRow.status,
    expiresAt: invitationRow.expiresAt.toISOString(),
    createdAt: invitationRow.createdAt.toISOString(),
  };
}

export function buildMemberEventData(
  member: { userId: string; workspaceId?: string; projectId?: string },
  role?: string,
  userInfo?: WebhookUser | null
): Record<string, unknown> {
  const data: Record<string, unknown> = {
    userId: member.userId,
    user: userInfo ?? null,
    role: role ?? null,
  };

  if (member.workspaceId) {
    data.workspaceId = member.workspaceId;
  }
  if (member.projectId) {
    data.projectId = member.projectId;
  }

  return data;
}

export function detectAdditionalEvents(
  event: WebhookEventType,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): WebhookEventType[] {
  if (event !== "task.updated") {
    return [];
  }

  const additional: WebhookEventType[] = [];

  const prevAssignee = before.assigneeId ?? null;
  const nextAssignee = after.assigneeId ?? null;

  if (prevAssignee !== nextAssignee) {
    if (prevAssignee === null && nextAssignee !== null) {
      additional.push("task.assigned");
    } else if (prevAssignee !== null && nextAssignee === null) {
      additional.push("task.unassigned");
    } else {
      additional.push("task.unassigned");
      additional.push("task.assigned");
    }
  }

  return additional;
}

async function fetchWebhookContext(
  db: Database,
  opts: FetchWebhookContextOpts
): Promise<WebhookContext> {
  const queries: [
    Promise<{ id: string; name: string; slug: string } | undefined>,
    Promise<{ id: string; name: string; email: string } | undefined>,
    Promise<{ id: string; name: string } | undefined>,
  ] = [
    db
      .select({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
      })
      .from(workspace)
      .where(eq(workspace.id, opts.workspaceId))
      .limit(1)
      .then((rows) => rows[0]),

    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
      })
      .from(user)
      .where(eq(user.id, opts.actorId))
      .limit(1)
      .then((rows) => rows[0]),

    opts.projectId
      ? db
          .select({
            id: project.id,
            name: project.name,
          })
          .from(project)
          .where(eq(project.id, opts.projectId))
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ];

  const [ws, actor, proj] = await Promise.all(queries);

  if (!ws) {
    throw new Error(`fetchWebhookContext: workspace "${opts.workspaceId}" not found`);
  }
  if (!actor) {
    throw new Error(`fetchWebhookContext: actor (user) "${opts.actorId}" not found`);
  }

  return {
    workspace: ws,
    project: proj,
    actor,
  };
}

export interface WebhookTarget {
  workspaceId: string;
  projectId?: string;
}

export interface WebhookEventDescriptor {
  event: WebhookEventType;
  data: Record<string, unknown>;
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export function currentProjectTarget(c: Context<AppEnv>): Required<WebhookTarget> {
  const currentProject = c.get("currentProject");
  if (!currentProject) {
    throw new Error(
      "currentProjectTarget: no resolved project — mount this handler after a project- or task-access guard"
    );
  }
  return { workspaceId: currentProject.workspaceId, projectId: currentProject.id };
}

async function selectActiveWebhooks(
  db: Database,
  { workspaceId, projectId }: WebhookTarget
): Promise<WebhookRow[]> {
  return db
    .select()
    .from(webhook)
    .where(
      and(
        eq(webhook.workspaceId, workspaceId),
        eq(webhook.active, true),
        projectId
          ? or(isNull(webhook.projectId), eq(webhook.projectId, projectId))
          : isNull(webhook.projectId)
      )
    );
}

function subscribesTo(row: WebhookRow, event: WebhookEventType): boolean {
  return (JSON.parse(row.events) as string[]).includes(event);
}

export function dispatchWebhook(
  c: Context<AppEnv>,
  target: WebhookTarget,
  events: WebhookEventDescriptor[]
): void {
  const db = c.get("db");
  const actorId = c.get("user")!.id;
  const sink = c.get("telemetry");

  deferWork(c, async () => {
    const webhooks = await selectActiveWebhooks(db, target);
    const deliveries = events.flatMap((descriptor) =>
      webhooks
        .filter((row) => subscribesTo(row, descriptor.event))
        .map((row) => ({ row, descriptor }))
    );
    if (deliveries.length === 0) return;

    const context = await fetchWebhookContext(db, { ...target, actorId });
    await Promise.all(
      deliveries.map(({ row, descriptor: { event, data, changes } }) =>
        deliverWebhook(
          db,
          row,
          crypto.randomUUID(),
          event,
          buildWebhookPayload(event, context, data, changes),
          sink
        )
      )
    );
  });
}
