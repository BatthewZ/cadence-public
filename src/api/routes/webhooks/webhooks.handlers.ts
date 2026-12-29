import type { SQL } from "drizzle-orm";
import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import { project } from "../../../db/schema/project";
import { webhook, webhookDelivery } from "../../../db/schema/webhook";
import { createWebhookSchema, updateWebhookSchema } from "../../../shared/schemas/webhook";
import { type WebhookEventType, WORKSPACE_SCOPED_EVENTS } from "../../../shared/types/webhook";
import type { AppEnv } from "../../env";
import { errorResponse } from "../../lib/error-response";
import { requireParam } from "../../lib/params";
import { validJson } from "../../lib/validated";
import type { WebhookTarget } from "../../lib/webhook-payloads";
import {
  deliverWebhook,
  generateWebhookSecret,
  isDevMode,
  MAX_WEBHOOKS_PER_WORKSPACE,
  omitSecret,
  scheduleWebhookCreatedEmail,
  validateWebhookUrl,
  type WebhookRow,
} from "../../lib/webhooks";
import {
  enforceTokenProjectBinding,
  enforceTokenWorkspaceWideAccess,
  tokenProjectScopeFilter,
} from "../../middleware/authorize";

type OwnedHandler = (c: Context<AppEnv>, owner: WebhookTarget) => Promise<Response>;

const webhookNotFound = (c: Context<AppEnv>) => errorResponse(c, "Webhook not found", 404);

function ownedBy({ workspaceId, projectId }: WebhookTarget): SQL | undefined {
  return and(
    eq(webhook.workspaceId, workspaceId),
    projectId === undefined ? undefined : eq(webhook.projectId, projectId)
  );
}

function refuseToken(
  c: Context<AppEnv>,
  workspaceId: string,
  projectId: string | null
): Response | null {
  return projectId === null
    ? enforceTokenWorkspaceWideAccess(c)
    : enforceTokenProjectBinding(c, { id: projectId, workspaceId });
}

function refuseUrl(c: Context<AppEnv>, url: string): Response | null {
  const result = validateWebhookUrl(url, { allowInsecure: isDevMode(c) });
  return result.valid ? null : errorResponse(c, result.error, 400);
}

function refuseEvents(
  c: Context<AppEnv>,
  projectId: string | null,
  events: readonly WebhookEventType[]
): Response | null {
  if (projectId === null || !events.some((event) => WORKSPACE_SCOPED_EVENTS.has(event))) {
    return null;
  }
  return errorResponse(
    c,
    "Project-scoped webhooks cannot subscribe to workspace or invitation events",
    400
  );
}

async function refuseRequestedProject(
  c: Context<AppEnv>,
  workspaceId: string,
  projectId: string | null
): Promise<Response | null> {
  const refusal = refuseToken(c, workspaceId, projectId);
  if (refusal || projectId === null) return refusal;

  const [found] = await c
    .get("db")
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.workspaceId, workspaceId)))
    .limit(1);
  return found ? null : errorResponse(c, "Project not found in this workspace", 400);
}

async function findWebhook(
  c: Context<AppEnv>,
  owner: WebhookTarget
): Promise<WebhookRow | Response> {
  const [row] = await c
    .get("db")
    .select()
    .from(webhook)
    .where(and(eq(webhook.id, requireParam(c, "webhookId")), ownedBy(owner)))
    .limit(1);
  if (!row) return webhookNotFound(c);
  return refuseToken(c, owner.workspaceId, row.projectId) ?? row;
}

async function selectDelivery(db: Database, deliveryId: string) {
  const [delivery] = await db
    .select({
      id: webhookDelivery.id,
      success: webhookDelivery.success,
      statusCode: webhookDelivery.statusCode,
      response: webhookDelivery.response,
    })
    .from(webhookDelivery)
    .where(eq(webhookDelivery.id, deliveryId))
    .limit(1);
  return delivery ?? null;
}

const create: OwnedHandler = async (c, owner) => {
  const db = c.get("db");
  const { workspaceId } = owner;
  const body = validJson(c, createWebhookSchema);
  const projectId = owner.projectId ?? body.projectId ?? null;

  const refusal =
    refuseUrl(c, body.url) ??
    (owner.projectId === undefined
      ? await refuseRequestedProject(c, workspaceId, projectId)
      : null) ??
    refuseEvents(c, projectId, body.events);
  if (refusal) return refusal;

  const existing = await db.$count(webhook, eq(webhook.workspaceId, workspaceId));
  if (existing >= MAX_WEBHOOKS_PER_WORKSPACE) {
    return errorResponse(
      c,
      `Maximum of ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks per workspace exceeded`,
      409
    );
  }

  const now = new Date();
  const [created] = await db
    .insert(webhook)
    .values({
      id: crypto.randomUUID(),
      workspaceId,
      projectId,
      name: body.name,
      url: body.url,
      secret: generateWebhookSecret(),
      events: JSON.stringify(body.events),
      active: true,
      consecutiveFailures: 0,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  scheduleWebhookCreatedEmail(c, {
    workspaceId,
    webhookName: created.name,
    webhookUrl: created.url,
    events: body.events,
    projectId: created.projectId,
    createdAt: created.createdAt,
  });

  return c.json({ webhook: created }, 201);
};

const list: OwnedHandler = async (c, owner) => {
  const rows = await c
    .get("db")
    .select()
    .from(webhook)
    .where(and(ownedBy(owner), tokenProjectScopeFilter(c, webhook.projectId)));
  return c.json({ webhooks: rows.map(omitSecret) });
};

const get: OwnedHandler = async (c, owner) => {
  const [found, deliveries] = await Promise.all([
    findWebhook(c, owner),
    c
      .get("db")
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.webhookId, requireParam(c, "webhookId")))
      .orderBy(desc(webhookDelivery.createdAt))
      .limit(20),
  ]);
  if (found instanceof Response) return found;
  return c.json({ webhook: omitSecret(found), deliveries });
};

const update: OwnedHandler = async (c, owner) => {
  const { workspaceId } = owner;
  const body = validJson(c, updateWebhookSchema);

  const existing = await findWebhook(c, owner);
  if (existing instanceof Response) return existing;

  const requestedProjectId = owner.projectId === undefined ? body.projectId : undefined;
  const projectId = requestedProjectId === undefined ? existing.projectId : requestedProjectId;
  const events = body.events ?? (JSON.parse(existing.events) as WebhookEventType[]);

  const refusal =
    (body.url !== undefined && body.url !== existing.url ? refuseUrl(c, body.url) : null) ??
    (requestedProjectId === undefined
      ? null
      : await refuseRequestedProject(c, workspaceId, requestedProjectId)) ??
    refuseEvents(c, projectId, events);
  if (refusal) return refusal;

  const [updated] = await c
    .get("db")
    .update(webhook)
    .set({
      projectId: requestedProjectId,
      name: body.name,
      url: body.url,
      events: body.events && JSON.stringify(body.events),
      active: body.active,
      consecutiveFailures: body.active && !existing.active ? 0 : undefined,
      secret: body.regenerateSecret ? generateWebhookSecret() : undefined,
      updatedAt: new Date(),
    })
    .where(and(eq(webhook.id, existing.id), ownedBy(owner)))
    .returning();
  if (!updated) return webhookNotFound(c);

  if (body.regenerateSecret) {
    c.header("Cache-Control", "no-store");
    return c.json({ webhook: updated });
  }
  return c.json({ webhook: omitSecret(updated) });
};

const remove: OwnedHandler = async (c, owner) => {
  const existing = await findWebhook(c, owner);
  if (existing instanceof Response) return existing;

  await c
    .get("db")
    .delete(webhook)
    .where(and(eq(webhook.id, existing.id), ownedBy(owner)));
  return c.body(null, 204);
};

const sendTest: OwnedHandler = async (c, owner) => {
  const db = c.get("db");
  const row = await findWebhook(c, owner);
  if (row instanceof Response) return row;

  const deliveryId = crypto.randomUUID();
  await deliverWebhook(db, row, deliveryId, "webhook.test" as never, {
    event: "webhook.test",
    timestamp: new Date().toISOString(),
    workspace: { id: row.workspaceId },
    ...(row.projectId !== null && { project: { id: row.projectId } }),
    data: { message: "This is a test webhook delivery" },
  });

  return c.json({ delivery: await selectDelivery(db, deliveryId) });
};

export function webhookHandlers(ownerOf: (c: Context<AppEnv>) => WebhookTarget) {
  const forOwner = (handler: OwnedHandler) => (c: Context<AppEnv>) => handler(c, ownerOf(c));
  return {
    create: forOwner(create),
    list: forOwner(list),
    get: forOwner(get),
    update: forOwner(update),
    remove: forOwner(remove),
    sendTest: forOwner(sendTest),
  };
}

export const {
  create: createWebhook,
  list: listWebhooks,
  get: getWebhook,
  update: updateWebhook,
  remove: deleteWebhook,
  sendTest: testWebhook,
} = webhookHandlers((c) => ({ workspaceId: requireParam(c, "workspaceId") }));
