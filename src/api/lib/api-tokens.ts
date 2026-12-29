import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../db";
import { type ApiToken, apiToken, user, workspaceMember } from "../../db/schema";
import { TOKEN_SCOPES } from "../../shared/constants/token-scopes";
import type { WorkspaceRole } from "../../shared/types/roles";
import type { AppEnv } from "../env";
import { deferWork } from "./defer";
import { logError } from "./log-path";

export const TOKEN_PREFIX = "cdn_pat_";

export const CALENDAR_FEED_TOKEN_PREFIX = "cdn_cal_";

export const TOKEN_RANDOM_BYTES = 32;

export const TOKEN_DISPLAY_PREFIX_LENGTH = 12;

export const KNOWN_SCOPES: ReadonlySet<string> = new Set(TOKEN_SCOPES);

export type ApiTokenUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ApiTokenWorkspaceMembership = {
  id: string;
  workspaceId: string;
  role: WorkspaceRole;
};

export type VerifyResult = {
  token: ApiToken;
  user: ApiTokenUser;
  workspaceMembership: ApiTokenWorkspaceMembership;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin);
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function bufferToHex(buf: ArrayBuffer): string {
  const view = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < view.length; i += 1) {
    out += view[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function requireTokenHashPepper(pepper: string | undefined): string {
  if (!pepper || pepper.length === 0) {
    throw new Error(
      "[api-tokens] TOKEN_HASH_PEPPER is required for PAT hashing — refusing to mint or verify with an unpeppered hash"
    );
  }
  return pepper;
}

export async function mintToken(
  prefix: string,
  pepper: string
): Promise<{
  plaintext: string;
  hash: string;
}> {
  const random = new Uint8Array(TOKEN_RANDOM_BYTES);
  crypto.getRandomValues(random);
  const plaintext = prefix + bytesToBase64Url(random);
  const hash = await hashToken(plaintext, pepper);
  return { plaintext, hash };
}

export async function generateApiToken(pepper: string): Promise<{
  plaintext: string;
  hash: string;
  prefix: string;
}> {
  const { plaintext, hash } = await mintToken(TOKEN_PREFIX, pepper);
  const prefix = plaintext.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
  return { plaintext, hash, prefix };
}

export async function hashToken(plaintext: string, pepper: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(plaintext));
  return bufferToHex(signature);
}

export function newApiTokenId(): string {
  return crypto.randomUUID();
}

export type ApiTokenStatus = "active" | "rotating" | "expired" | "revoked";

type TokenLifecycle = Pick<ApiToken, "revokedAt" | "revokeAt" | "expiresAt" | "rotatedToId">;

export function tokenStatus(token: TokenLifecycle, now: number): ApiTokenStatus {
  if (token.revokedAt !== null) return "revoked";
  if (token.revokeAt !== null && token.revokeAt.getTime() <= now) return "revoked";
  if (token.expiresAt !== null && token.expiresAt.getTime() < now) return "expired";
  return token.rotatedToId === null ? "active" : "rotating";
}

function isUsable(status: ApiTokenStatus): boolean {
  return status === "active" || status === "rotating";
}

export async function verifyToken(
  db: Database,
  plaintext: string,
  pepper: string
): Promise<VerifyResult | null> {
  if (typeof plaintext !== "string" || !plaintext.startsWith(TOKEN_PREFIX)) {
    return null;
  }

  const hash = await hashToken(plaintext, pepper);

  const [row] = await db
    .select({
      token: apiToken,
      user: user,
      membership: workspaceMember,
    })
    .from(apiToken)
    .innerJoin(user, eq(user.id, apiToken.userId))
    .leftJoin(
      workspaceMember,
      and(
        eq(workspaceMember.workspaceId, apiToken.workspaceId),
        eq(workspaceMember.userId, apiToken.userId)
      )
    )
    .where(eq(apiToken.tokenHash, hash))
    .limit(1);

  if (!row?.membership || !isUsable(tokenStatus(row.token, Date.now()))) return null;

  return {
    token: row.token,
    user: {
      id: row.user.id,
      name: row.user.name,
      email: row.user.email,
      emailVerified: row.user.emailVerified,
      image: row.user.image,
      createdAt: row.user.createdAt,
      updatedAt: row.user.updatedAt,
    },
    workspaceMembership: {
      id: row.membership.id,
      workspaceId: row.membership.workspaceId,
      role: row.membership.role,
    },
  };
}

export function parseScopes(scopesJson: string): string[] {
  try {
    const parsed = JSON.parse(scopesJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === "string");
  } catch {
    return [];
  }
}

export function parseProjectIds(projectIdsJson: string | null): string[] {
  if (projectIdsJson === null || projectIdsJson === "") return [];
  try {
    const parsed = JSON.parse(projectIdsJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === "string");
  } catch {
    return [];
  }
}

export function hasScope(token: ApiToken, required: string): boolean {
  const scopes = parseScopes(token.scopes);
  if (scopes.includes(required)) return true;

  const colonIndex = required.indexOf(":");
  if (colonIndex === -1) return false;

  const action = required.slice(colonIndex + 1);
  if (action === "read" && scopes.includes("read:*")) return true;
  if (action === "write" && scopes.includes("write:*")) return true;

  return false;
}

export function canAccessProject(token: ApiToken, projectId: string): boolean {
  if (token.projectScope === "all") return true;
  if (token.projectScope === "selected") {
    return parseProjectIds(token.projectIds).includes(projectId);
  }
  return false;
}

export function bumpLastUsedAt(c: Context<AppEnv>, tokenId: string): void {
  deferWork(c, async () => {
    try {
      const db = c.get("db");
      await db.update(apiToken).set({ lastUsedAt: new Date() }).where(eq(apiToken.id, tokenId));
    } catch (error) {
      logError(
        "Failed to record API token use",
        { lib: "api-tokens", op: "bumpLastUsedAt", tokenId },
        error,
        c
      );
    }
  });
}
