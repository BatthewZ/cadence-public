import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";

import {
  type ApiToken,
  apiToken,
  type NewApiToken,
  project,
  user as schemaUser,
  workspace,
} from "../../../db/schema";
import { createApiTokenSchema } from "../../../shared/schemas/api-token";
import type { AppEnv } from "../../env";
import {
  type ApiTokenStatus,
  generateApiToken,
  KNOWN_SCOPES,
  newApiTokenId,
  parseProjectIds,
  parseScopes,
  requireTokenHashPepper,
  tokenStatus,
} from "../../lib/api-tokens";
import { deferWork } from "../../lib/defer";
import { createEmailService } from "../../lib/email";
import { resolveEmailFrom } from "../../lib/email/from";
import { workspaceSettingsUrl } from "../../lib/email/settings-url";
import { apiTokenCreatedEmail } from "../../lib/email/templates/api-token-created";
import { apiTokenRevokedEmail } from "../../lib/email/templates/api-token-revoked";
import { apiTokenRotatedEmail } from "../../lib/email/templates/api-token-rotated";
import { errorResponse, throwWithContext } from "../../lib/error-response";
import { logError } from "../../lib/log-path";
import { requireParam, requireParams } from "../../lib/params";
import { validJson, validQuery } from "../../lib/validated";

export const DEFAULT_EXPIRES_IN_DAYS = 365;

export const ROTATION_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export const listApiTokensQuerySchema = z.object({
  includeRevoked: z.enum(["true", "false"]).optional(),
});

export type ListApiTokensQuery = z.infer<typeof listApiTokensQuerySchema>;

export type ApiTokenView = {
  id: string;
  userId: string;
  workspaceId: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  projectScope: string;
  projectIds: string[] | null;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokeAt: Date | null;
  revokedAt: Date | null;
  rotatedToId: string | null;
  createdAt: Date;
  status: ApiTokenStatus;
};

function toView(token: ApiToken, now = Date.now()): ApiTokenView {
  return {
    id: token.id,
    userId: token.userId,
    workspaceId: token.workspaceId,
    name: token.name,
    tokenPrefix: token.tokenPrefix,
    scopes: parseScopes(token.scopes),
    projectScope: token.projectScope,
    projectIds: token.projectScope === "selected" ? parseProjectIds(token.projectIds) : null,
    lastUsedAt: token.lastUsedAt,
    expiresAt: token.expiresAt,
    revokeAt: token.revokeAt,
    revokedAt: token.revokedAt,
    rotatedToId: token.rotatedToId,
    createdAt: token.createdAt,
    status: tokenStatus(token, now),
  };
}

function isWorkspaceAdmin(c: Context<AppEnv>): boolean {
  const membership = c.get("workspaceMembership");
  if (!membership) return false;
  return membership.role === "owner" || membership.role === "admin";
}

export async function listApiTokens(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");
  const query: ListApiTokensQuery =
    (validQuery(c, listApiTokensQuerySchema) as ListApiTokensQuery | undefined) ?? {};
  const includeRevoked = query.includeRevoked === "true";

  const baseWhere = eq(apiToken.workspaceId, workspaceId);
  const ownershipWhere = isWorkspaceAdmin(c)
    ? baseWhere
    : and(baseWhere, eq(apiToken.userId, user.id));
  const where = includeRevoked ? ownershipWhere : and(ownershipWhere, isNull(apiToken.revokedAt));

  const rows = await db.select().from(apiToken).where(where);
  const now = Date.now();
  const tokens = rows
    .map((row) => toView(row, now))
    .filter((token) => includeRevoked || token.status !== "revoked");
  return c.json({ tokens });
}

export async function getApiToken(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const { workspaceId, tokenId } = requireParams(c, "workspaceId", "tokenId");

  const [row] = await db
    .select()
    .from(apiToken)
    .where(and(eq(apiToken.id, tokenId), eq(apiToken.workspaceId, workspaceId)))
    .limit(1);

  if (!row) return errorResponse(c, "API token not found", 404);

  if (row.userId !== user.id && !isWorkspaceAdmin(c)) {
    return errorResponse(c, "API token not found", 404);
  }

  return c.json({ token: toView(row) });
}

export async function createApiToken(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");
  const body = validJson(c, createApiTokenSchema);

  for (const scope of body.scopes) {
    if (!KNOWN_SCOPES.has(scope)) {
      return errorResponse(c, `Unknown scope: ${scope}`, 400);
    }
  }

  const uniqueScopes = new Set(body.scopes);
  if (uniqueScopes.size !== body.scopes.length) {
    return errorResponse(c, "Duplicate scopes are not allowed", 400);
  }

  let projectIdsJson: string | null = null;
  if (body.projectScope === "selected") {
    const requested = body.projectIds ?? [];
    if (requested.length === 0) {
      return errorResponse(c, "projectIds is required when projectScope is 'selected'", 400);
    }

    const uniqueIds = Array.from(new Set(requested));
    const existing = await db
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.workspaceId, workspaceId), inArray(project.id, uniqueIds)));

    const existingIds = new Set(existing.map((p) => p.id));
    const missing = uniqueIds.filter((id) => !existingIds.has(id));
    if (missing.length > 0) {
      return errorResponse(c, `Project ids not found in workspace: ${missing.join(", ")}`, 400);
    }

    projectIdsJson = JSON.stringify(uniqueIds);
  }

  const pepper = requireTokenHashPepper(c.env.TOKEN_HASH_PEPPER);
  const { plaintext, hash, prefix } = await generateApiToken(pepper);
  const id = newApiTokenId();
  const now = new Date();
  const expiresInDays = body.expiresInDays ?? DEFAULT_EXPIRES_IN_DAYS;
  const expiresAt = new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000);

  const newRow: NewApiToken = {
    id,
    userId: user.id,
    workspaceId,
    name: body.name,
    tokenHash: hash,
    tokenPrefix: prefix,
    scopes: JSON.stringify(body.scopes),
    projectScope: body.projectScope,
    projectIds: projectIdsJson,
    lastUsedAt: null,
    expiresAt,
    revokeAt: null,
    revokedAt: null,
    rotatedToId: null,
    createdAt: now,
  };

  let created: ApiToken | undefined;
  try {
    [created] = await db.insert(apiToken).values(newRow).returning();
  } catch (error) {
    throwWithContext(error, "createApiToken");
  }
  if (!created) {
    throw new Error("[createApiToken] insert returned no row");
  }

  const [ws] = await db
    .select({ name: workspace.name, slug: workspace.slug })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);

  scheduleCreationEmail(c, {
    userId: created.userId,
    tokenId: created.id,
    recipientEmail: user.email,
    recipientName: user.name,
    tokenName: created.name,
    workspace: ws,
    scopes: parseScopes(created.scopes),
    createdAt: created.createdAt,
  });

  return c.json({ token: { ...toView(created), plaintext } }, 201);
}

function scheduleCreationEmail(
  c: Context<AppEnv>,
  args: {
    userId: string;
    tokenId: string;
    recipientEmail: string;
    recipientName: string;
    tokenName: string;
    workspace: { name: string; slug: string } | undefined;
    scopes: string[];
    createdAt: Date;
  }
) {
  deferWork(c, async () => {
    try {
      const env = c.env;
      const emailService = createEmailService({
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
      });
      const { subject, html, text } = apiTokenCreatedEmail({
        recipientName: args.recipientName,
        tokenName: args.tokenName,
        workspaceName: args.workspace?.name ?? "your workspace",
        scopes: args.scopes,
        createdAt: args.createdAt,
        settingsUrl: workspaceSettingsUrl(env, args.workspace, "api-tokens"),
      });
      await emailService.send({
        to: args.recipientEmail,
        from: resolveEmailFrom(env),
        subject,
        html,
        text,
      });
    } catch (error) {
      logError(
        "Failed to send API token creation email",
        {
          handler: "createApiToken",
          op: "sendCreationEmail",
          userId: args.userId,
          tokenId: args.tokenId,
        },
        error,
        c
      );
    }
  });
}

function scheduleRotationEmail(
  c: Context<AppEnv>,
  args: {
    userId: string;
    tokenId: string;
    recipientEmail: string;
    recipientName: string;
    tokenName: string;
    workspace: { name: string; slug: string } | undefined;
    rotatedAt: Date;
    oldTokenPrefix: string;
    revokeAt: Date;
  }
) {
  deferWork(c, async () => {
    try {
      const env = c.env;
      const emailService = createEmailService({
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
      });
      const { subject, html, text } = apiTokenRotatedEmail({
        recipientName: args.recipientName,
        tokenName: args.tokenName,
        workspaceName: args.workspace?.name ?? "your workspace",
        rotatedAt: args.rotatedAt,
        oldTokenPrefix: args.oldTokenPrefix,
        revokeAt: args.revokeAt,
        settingsUrl: workspaceSettingsUrl(env, args.workspace, "api-tokens"),
      });
      await emailService.send({
        to: args.recipientEmail,
        from: resolveEmailFrom(env),
        subject,
        html,
        text,
      });
    } catch (error) {
      logError(
        "Failed to send API token rotation email",
        {
          handler: "rotateApiToken",
          op: "sendRotationEmail",
          userId: args.userId,
          tokenId: args.tokenId,
        },
        error,
        c
      );
    }
  });
}

function scheduleRevocationEmail(
  c: Context<AppEnv>,
  args: {
    userId: string;
    tokenId: string;
    recipientEmail: string;
    recipientName: string;
    tokenName: string;
    workspace: { name: string; slug: string } | undefined;
    revokedAt: Date;
    revokedByAdmin: boolean;
  }
) {
  deferWork(c, async () => {
    try {
      const env = c.env;
      const emailService = createEmailService({
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
      });
      const { subject, html, text } = apiTokenRevokedEmail({
        recipientName: args.recipientName,
        tokenName: args.tokenName,
        workspaceName: args.workspace?.name ?? "your workspace",
        revokedAt: args.revokedAt,
        revokedByAdmin: args.revokedByAdmin,
        settingsUrl: workspaceSettingsUrl(env, args.workspace, "api-tokens"),
      });
      await emailService.send({
        to: args.recipientEmail,
        from: resolveEmailFrom(env),
        subject,
        html,
        text,
      });
    } catch (error) {
      logError(
        "Failed to send API token revocation email",
        {
          handler: "revokeApiToken",
          op: "sendRevocationEmail",
          userId: args.userId,
          tokenId: args.tokenId,
        },
        error,
        c
      );
    }
  });
}

export async function rotateApiToken(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const { workspaceId, tokenId } = requireParams(c, "workspaceId", "tokenId");

  const [old] = await db
    .select()
    .from(apiToken)
    .where(and(eq(apiToken.id, tokenId), eq(apiToken.workspaceId, workspaceId)))
    .limit(1);

  if (!old) return errorResponse(c, "API token not found", 404);
  if (old.userId !== user.id) {
    return errorResponse(c, "Only the token owner can rotate it", 403);
  }
  const status = tokenStatus(old, Date.now());
  if (status === "revoked") {
    return errorResponse(c, "Cannot rotate a revoked token", 409);
  }
  if (status === "expired") {
    return errorResponse(c, "This token has expired. Create a new one instead", 409);
  }
  if (old.rotatedToId !== null) {
    return errorResponse(c, "Token has already been rotated", 409);
  }

  const pepper = requireTokenHashPepper(c.env.TOKEN_HASH_PEPPER);
  const { plaintext, hash, prefix } = await generateApiToken(pepper);
  const newId = newApiTokenId();
  const now = new Date();
  const revokeAt = new Date(now.getTime() + ROTATION_GRACE_MS);

  const newRow: NewApiToken = {
    id: newId,
    userId: old.userId,
    workspaceId: old.workspaceId,
    name: `${old.name} (rotated)`,
    tokenHash: hash,
    tokenPrefix: prefix,
    scopes: old.scopes,
    projectScope: old.projectScope,
    projectIds: old.projectIds,
    lastUsedAt: null,
    expiresAt: old.expiresAt,
    revokeAt: null,
    revokedAt: null,
    rotatedToId: null,
    createdAt: now,
  };

  let createdRows: ApiToken[];
  try {
    [createdRows] = await db.batch([
      db.insert(apiToken).values(newRow).returning(),
      db.update(apiToken).set({ rotatedToId: newId, revokeAt }).where(eq(apiToken.id, old.id)),
    ] as const);
  } catch (error) {
    throwWithContext(error, "rotateApiToken");
  }

  const created = createdRows[0];
  if (!created) {
    throw new Error("[rotateApiToken] insert returned no row");
  }

  const [ws] = await db
    .select({ name: workspace.name, slug: workspace.slug })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);

  scheduleRotationEmail(c, {
    userId: created.userId,
    tokenId: created.id,
    recipientEmail: user.email,
    recipientName: user.name,
    tokenName: created.name,
    workspace: ws,
    rotatedAt: created.createdAt,
    oldTokenPrefix: old.tokenPrefix,
    revokeAt,
  });

  return c.json({ token: { ...toView(created), plaintext } }, 201);
}

export async function revokeApiToken(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const { workspaceId, tokenId } = requireParams(c, "workspaceId", "tokenId");

  const [row] = await db
    .select()
    .from(apiToken)
    .where(and(eq(apiToken.id, tokenId), eq(apiToken.workspaceId, workspaceId)))
    .limit(1);

  if (!row) return errorResponse(c, "API token not found", 404);
  if (row.userId !== user.id && !isWorkspaceAdmin(c)) {
    return errorResponse(c, "API token not found", 404);
  }

  const now = new Date();
  if (tokenStatus(row, now.getTime()) === "revoked") {
    return c.json({ ok: true, alreadyRevoked: true });
  }

  await db.update(apiToken).set({ revokedAt: now }).where(eq(apiToken.id, tokenId));

  const [ws] = await db
    .select({ name: workspace.name, slug: workspace.slug })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);

  let ownerEmail = user.email;
  let ownerName = user.name;
  let revokedByAdmin = false;
  if (row.userId !== user.id) {
    revokedByAdmin = true;
    const [owner] = await db
      .select({ email: schemaUser.email, name: schemaUser.name })
      .from(schemaUser)
      .where(eq(schemaUser.id, row.userId))
      .limit(1);
    if (owner) {
      ownerEmail = owner.email;
      ownerName = owner.name;
    }
  }

  scheduleRevocationEmail(c, {
    userId: row.userId,
    tokenId: row.id,
    recipientEmail: ownerEmail,
    recipientName: ownerName,
    tokenName: row.name,
    workspace: ws,
    revokedAt: now,
    revokedByAdmin,
  });

  return c.json({ ok: true });
}
