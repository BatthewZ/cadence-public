/// <reference types="@cloudflare/workers-types" />

import fs from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it, vi } from "vitest";

import { createDb } from "../../db";
import { type ApiToken, apiToken, calendarFeedToken } from "../../db/schema";
import {
  type ScopeResource,
  TOKEN_SCOPES,
  type TokenScope,
} from "../../shared/constants/token-scopes";
import type { AppEnv } from "../env";
import {
  createTestD1,
  makeTestUser,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";
import {
  bumpLastUsedAt,
  CALENDAR_FEED_TOKEN_PREFIX,
  canAccessProject,
  generateApiToken,
  hashToken,
  hasScope,
  KNOWN_SCOPES,
  mintToken,
  newApiTokenId,
  parseProjectIds,
  parseScopes,
  TOKEN_PREFIX,
  tokenStatus,
  verifyToken,
} from "./api-tokens";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
});

afterAll(async () => {
  await dispose();
});

function makeToken(overrides: Partial<ApiToken> = {}): ApiToken {
  const base: ApiToken = {
    id: "tok-test",
    userId: TEST_USER.id,
    workspaceId: "ws-test",
    name: "test",
    tokenHash: "deadbeef",
    tokenPrefix: "cdn_pat_abcd",
    scopes: JSON.stringify([]),
    projectScope: "all",
    projectIds: null,
    lastUsedAt: null,
    expiresAt: null,
    revokeAt: null,
    revokedAt: null,
    rotatedToId: null,
    createdAt: new Date(),
  };
  return { ...base, ...overrides };
}

async function insertToken(opts: {
  id?: string;
  userId?: string;
  workspaceId?: string;
  hash: string;
  prefix: string;
  scopes?: string[];
  projectScope?: "all" | "selected";
  projectIds?: string[] | null;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  revokeAt?: Date | null;
  rotatedToId?: string | null;
}) {
  const db = createDb(d1);
  const id = opts.id ?? newApiTokenId();
  await db.insert(apiToken).values({
    id,
    userId: opts.userId ?? TEST_USER.id,
    workspaceId: opts.workspaceId ?? workspaceId,
    name: "Test Token",
    tokenHash: opts.hash,
    tokenPrefix: opts.prefix,
    scopes: JSON.stringify(opts.scopes ?? ["task:read"]),
    projectScope: opts.projectScope ?? "all",
    projectIds:
      opts.projectIds === undefined
        ? null
        : opts.projectIds === null
          ? null
          : JSON.stringify(opts.projectIds),
    expiresAt: opts.expiresAt ?? null,
    revokedAt: opts.revokedAt ?? null,
    revokeAt: opts.revokeAt ?? null,
    rotatedToId: opts.rotatedToId ?? null,
    createdAt: new Date(),
  });
  return id;
}

describe("generateApiToken", () => {
  it("returns a plaintext that starts with the cdn_pat_ prefix", async () => {
    const { plaintext } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    expect(plaintext.startsWith(TOKEN_PREFIX)).toBe(true);
  });

  it("encodes 32 random bytes as base64url (43 chars) plus the 8-char prefix", async () => {
    const { plaintext } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    expect(plaintext.length).toBe(TOKEN_PREFIX.length + 43);
  });

  it("uses only base64url-safe characters after the prefix", async () => {
    const { plaintext } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const body = plaintext.slice(TOKEN_PREFIX.length);
    expect(body).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("produces a different plaintext on every call (entropy sanity check)", async () => {
    const a = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const b = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    expect(a.plaintext).not.toBe(b.plaintext);
    expect(a.hash).not.toBe(b.hash);
  });

  it("derives the 12-char display prefix from the plaintext", async () => {
    const { plaintext, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    expect(prefix.length).toBe(12);
    expect(prefix).toBe(plaintext.slice(0, 12));
    expect(prefix.startsWith(TOKEN_PREFIX)).toBe(true);
  });

  it("returns a hash that matches hashToken(plaintext, pepper)", async () => {
    const { plaintext, hash } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const recomputed = await hashToken(plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(hash).toBe(recomputed);
  });
});

describe("mintToken", () => {
  it("produces cdn_cal_ + 43 base64url chars for the calendar feed prefix", async () => {
    const { plaintext } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
    expect(plaintext.startsWith(CALENDAR_FEED_TOKEN_PREFIX)).toBe(true);
    const body = plaintext.slice(CALENDAR_FEED_TOKEN_PREFIX.length);
    expect(body.length).toBe(43);
    expect(body).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("returns a hash equal to hashToken(plaintext, pepper)", async () => {
    const { plaintext, hash } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
    const recomputed = await hashToken(plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(hash).toBe(recomputed);
  });

  it("produces distinct plaintexts and hashes on every call (entropy sanity check)", async () => {
    const a = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
    const b = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
    expect(a.plaintext).not.toBe(b.plaintext);
    expect(a.hash).not.toBe(b.hash);
  });
});

describe("hashToken", () => {
  it("is deterministic for the same input + pepper", async () => {
    const a = await hashToken("cdn_pat_deterministic", TEST_TOKEN_HASH_PEPPER);
    const b = await hashToken("cdn_pat_deterministic", TEST_TOKEN_HASH_PEPPER);
    expect(a).toBe(b);
  });

  it("returns a 64-character lowercase hex string (HMAC-SHA256)", async () => {
    const h = await hashToken("cdn_pat_anything", TEST_TOKEN_HASH_PEPPER);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("produces different output for different input", async () => {
    const a = await hashToken("cdn_pat_a", TEST_TOKEN_HASH_PEPPER);
    const b = await hashToken("cdn_pat_b", TEST_TOKEN_HASH_PEPPER);
    expect(a).not.toBe(b);
  });

  it("produces different output for the same plaintext under a different pepper", async () => {
    const a = await hashToken("cdn_pat_same", "pepper-one");
    const b = await hashToken("cdn_pat_same", "pepper-two");
    expect(a).not.toBe(b);
  });
});

describe("newApiTokenId", () => {
  it("returns a unique string on each call", () => {
    const a = newApiTokenId();
    const b = newApiTokenId();
    expect(typeof a).toBe("string");
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });
});

describe("KNOWN_SCOPES", () => {
  it("accepts exactly the scopes tokens may already be stored with", () => {
    expect([...KNOWN_SCOPES].sort()).toEqual([
      "attachment:read",
      "attachment:write",
      "invitation:write",
      "label:read",
      "label:write",
      "project:delete",
      "project:read",
      "project:write",
      "read:*",
      "task:delete",
      "task:read",
      "task:write",
      "team:read",
      "team:write",
      "webhook:read",
      "webhook:write",
      "workspace:read",
      "workspace:write",
      "write:*",
    ]);
  });

  it("accepts exactly the shared scope catalogue", () => {
    expect([...KNOWN_SCOPES]).toEqual([...TOKEN_SCOPES]);
  });

  it("makes a misspelt scope or resource a type error", () => {
    expectTypeOf<"task:wirte">().not.toExtend<TokenScope>();
    expectTypeOf<string>().not.toExtend<TokenScope>();
    expectTypeOf<ScopeResource>().toEqualTypeOf<
      "attachment" | "invitation" | "label" | "project" | "task" | "team" | "webhook" | "workspace"
    >();
  });
});

describe("parseScopes", () => {
  it("returns the parsed array for valid JSON", () => {
    expect(parseScopes(JSON.stringify(["task:read", "task:write"]))).toEqual([
      "task:read",
      "task:write",
    ]);
  });

  it("returns [] for an empty array", () => {
    expect(parseScopes("[]")).toEqual([]);
  });

  it("returns [] for corrupt JSON without throwing", () => {
    expect(parseScopes("not json")).toEqual([]);
  });

  it("returns [] when JSON is not an array", () => {
    expect(parseScopes('"task:read"')).toEqual([]);
    expect(parseScopes("{}")).toEqual([]);
  });

  it("filters non-string entries", () => {
    expect(parseScopes('["task:read", 42, null]')).toEqual(["task:read"]);
  });
});

describe("parseProjectIds", () => {
  it("returns [] for null", () => {
    expect(parseProjectIds(null)).toEqual([]);
  });

  it("returns [] for empty string", () => {
    expect(parseProjectIds("")).toEqual([]);
  });

  it("parses an array of strings", () => {
    expect(parseProjectIds(JSON.stringify(["a", "b"]))).toEqual(["a", "b"]);
  });

  it("returns [] for corrupt JSON", () => {
    expect(parseProjectIds("xyz")).toEqual([]);
  });

  it("returns [] when JSON is not an array", () => {
    expect(parseProjectIds("{}")).toEqual([]);
  });
});

describe("hasScope", () => {
  it("matches an exact scope grant", () => {
    const t = makeToken({ scopes: JSON.stringify(["task:write"]) });
    expect(hasScope(t, "task:write")).toBe(true);
  });

  it("returns false when the scope is missing", () => {
    const t = makeToken({ scopes: JSON.stringify(["task:read"]) });
    expect(hasScope(t, "task:write")).toBe(false);
  });

  it("grants read:* for any *:read scope", () => {
    const t = makeToken({ scopes: JSON.stringify(["read:*"]) });
    expect(hasScope(t, "task:read")).toBe(true);
    expect(hasScope(t, "workspace:read")).toBe(true);
    expect(hasScope(t, "project:read")).toBe(true);
    expect(hasScope(t, "webhook:read")).toBe(true);
  });

  it("does not grant write actions through read:*", () => {
    const t = makeToken({ scopes: JSON.stringify(["read:*"]) });
    expect(hasScope(t, "task:write")).toBe(false);
    expect(hasScope(t, "project:write")).toBe(false);
  });

  it("grants write:* for any *:write scope", () => {
    const t = makeToken({ scopes: JSON.stringify(["write:*"]) });
    expect(hasScope(t, "task:write")).toBe(true);
    expect(hasScope(t, "project:write")).toBe(true);
    expect(hasScope(t, "label:write")).toBe(true);
    expect(hasScope(t, "webhook:write")).toBe(true);
  });

  it("does not grant project:delete through write:*", () => {
    const t = makeToken({ scopes: JSON.stringify(["write:*"]) });
    expect(hasScope(t, "project:delete")).toBe(false);
    expect(hasScope(t, "task:delete")).toBe(false);
  });

  it("does not grant read actions through write:*", () => {
    const t = makeToken({ scopes: JSON.stringify(["write:*"]) });
    expect(hasScope(t, "task:read")).toBe(false);
  });

  it("returns false (no throw) when scopes JSON is corrupt", () => {
    const t = makeToken({ scopes: "{not json" });
    expect(hasScope(t, "task:read")).toBe(false);
  });

  it("returns false for scope strings without the resource:action grammar when not directly granted", () => {
    const t = makeToken({ scopes: JSON.stringify(["read:*"]) });
    expect(hasScope(t, "admin")).toBe(false);
  });

  it("still grants directly-listed unknown scopes (forward compatibility)", () => {
    const t = makeToken({ scopes: JSON.stringify(["future:thing"]) });
    expect(hasScope(t, "future:thing")).toBe(true);
  });
});

describe("canAccessProject", () => {
  it("returns true for projectScope=all regardless of projectId", () => {
    const t = makeToken({ projectScope: "all", projectIds: null });
    expect(canAccessProject(t, "anything")).toBe(true);
    expect(canAccessProject(t, "another")).toBe(true);
  });

  it("returns true for selected scope when projectId is in the list", () => {
    const t = makeToken({
      projectScope: "selected",
      projectIds: JSON.stringify(["proj-1", "proj-2"]),
    });
    expect(canAccessProject(t, "proj-1")).toBe(true);
    expect(canAccessProject(t, "proj-2")).toBe(true);
  });

  it("returns false for selected scope when projectId is NOT in the list", () => {
    const t = makeToken({
      projectScope: "selected",
      projectIds: JSON.stringify(["proj-1"]),
    });
    expect(canAccessProject(t, "proj-2")).toBe(false);
  });

  it("returns false for selected scope with null projectIds (defensive)", () => {
    const t = makeToken({ projectScope: "selected", projectIds: null });
    expect(canAccessProject(t, "any")).toBe(false);
  });

  it("returns false for selected scope with corrupt projectIds JSON", () => {
    const t = makeToken({
      projectScope: "selected",
      projectIds: "not json",
    });
    expect(canAccessProject(t, "proj-1")).toBe(false);
  });

  it("returns false for an unknown projectScope value (defensive)", () => {
    const t = makeToken({
      projectScope: "wild" as ApiToken["projectScope"],
      projectIds: null,
    });
    expect(canAccessProject(t, "any")).toBe(false);
  });
});

const NOW = Date.UTC(2026, 0, 15);
const justBefore = new Date(NOW - 1000);
const atNow = new Date(NOW);
const justAfter = new Date(NOW + 1000);

const LIFECYCLES = [
  { state: "untouched", token: {}, status: "active" },
  { state: "not yet expired", token: { expiresAt: justAfter }, status: "active" },
  { state: "expiring this instant", token: { expiresAt: atNow }, status: "active" },
  { state: "past expiresAt", token: { expiresAt: justBefore }, status: "expired" },
  {
    state: "rotated, in its grace period",
    token: { rotatedToId: "next", revokeAt: justAfter },
    status: "rotating",
  },
  {
    state: "rotated, then expired within its grace period",
    token: { rotatedToId: "next", revokeAt: justAfter, expiresAt: justBefore },
    status: "expired",
  },
  {
    state: "rotated, at revokeAt, not yet swept",
    token: { rotatedToId: "next", revokeAt: atNow },
    status: "revoked",
  },
  {
    state: "rotated, past revokeAt, not yet swept",
    token: { rotatedToId: "next", revokeAt: justBefore },
    status: "revoked",
  },
  {
    state: "past revokeAt and expiresAt",
    token: { revokeAt: justBefore, expiresAt: justBefore },
    status: "revoked",
  },
  { state: "revoked by hand", token: { revokedAt: justBefore }, status: "revoked" },
  {
    state: "revoked by hand during its grace period",
    token: { rotatedToId: "next", revokeAt: justAfter, revokedAt: justBefore },
    status: "revoked",
  },
] as const;

describe("token lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(LIFECYCLES)("a token $state is $status", ({ token, status }) => {
    expect(tokenStatus(makeToken(token), NOW)).toBe(status);
  });

  it.each(LIFECYCLES)(
    "authentication agrees with the status of a token $state",
    async ({ token, status }) => {
      const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
      const successorId = await insertToken({ hash: `successor-${hash}`, prefix });
      await insertToken({
        hash,
        prefix,
        ...token,
        rotatedToId: "rotatedToId" in token ? successorId : null,
      });
      vi.useFakeTimers({ now: NOW, toFake: ["Date"] });

      const verified = await verifyToken(createDb(d1), plaintext, TEST_TOKEN_HASH_PEPPER);

      expect(verified !== null).toBe(status === "active" || status === "rotating");
    }
  );
});

describe("verifyToken", () => {
  it("returns user/token/membership for a valid, active token", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({ hash, prefix });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);

    expect(result).not.toBeNull();
    expect(result?.user.id).toBe(TEST_USER.id);
    expect(result?.user.email).toBe(TEST_USER.email);
    expect(result?.token.tokenHash).toBe(hash);
    expect(result?.workspaceMembership.workspaceId).toBe(workspaceId);
    expect(result?.workspaceMembership.role).toBe("owner");
  });

  it("returns null and skips DB lookup when prefix is wrong", async () => {
    const db = createDb(d1);
    const selectSpy = vi.spyOn(db, "select");

    const result = await verifyToken(db, "ghp_not_our_token_at_all", TEST_TOKEN_HASH_PEPPER);

    expect(result).toBeNull();
    expect(selectSpy).not.toHaveBeenCalled();
    selectSpy.mockRestore();
  });

  it("cheap-rejects a cdn_cal_ calendar feed token (feed tokens never grant API access)", async () => {
    const { plaintext } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);

    const db = createDb(d1);
    const selectSpy = vi.spyOn(db, "select");

    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);

    expect(result).toBeNull();
    expect(selectSpy).not.toHaveBeenCalled();
    selectSpy.mockRestore();
  });

  it("returns null when the hash is not in the DB", async () => {
    const { plaintext } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).toBeNull();
  });

  it("returns null when the token is revoked", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      revokedAt: new Date(Date.now() - 1000),
    });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).toBeNull();
  });

  it("returns null once revokeAt has passed, before any sweep has set revokedAt", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({ hash, prefix, revokeAt: new Date(Date.now() - 60_000) });

    expect(await verifyToken(createDb(d1), plaintext, TEST_TOKEN_HASH_PEPPER)).toBeNull();
  });

  it("returns the token while revokeAt is in the future (rotation grace period)", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const id = await insertToken({ hash, prefix, revokeAt: new Date(Date.now() + 60_000) });

    const result = await verifyToken(createDb(d1), plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result?.token.id).toBe(id);
  });

  it("returns null when the token has expired", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).toBeNull();
  });

  it("returns the token when expiresAt is in the future", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).not.toBeNull();
  });

  it("returns the token when expiresAt is null (never expires)", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({ hash, prefix, expiresAt: null });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).not.toBeNull();
  });

  it("returns null when the owning user is no longer a workspace member", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      userId: TEST_USER_2.id,
      workspaceId,
    });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).toBeNull();
  });

  it("returns the token when the owning user becomes a member again", async () => {
    await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      userId: TEST_USER_2.id,
      workspaceId,
    });

    const db = createDb(d1);
    const result = await verifyToken(db, plaintext, TEST_TOKEN_HASH_PEPPER);
    expect(result).not.toBeNull();
    expect(result?.workspaceMembership.role).toBe("member");
  });
});

describe("0041_end_former_member_credentials", () => {
  const FORMER_MEMBER = makeTestUser("former-member", "Former Member");
  const MEMBER = makeTestUser("current-member", "Current Member");
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../../../migrations/0041_end_former_member_credentials.sql"),
    "utf-8"
  );
  let leftWorkspaceId: string;
  let currentWorkspaceId: string;

  async function runMigration(): Promise<void> {
    await d1.batch(
      migration.split("--> statement-breakpoint").map((statement) => d1.prepare(statement))
    );
  }

  async function seedCredentials(userId: string, inWorkspaceId: string, label: string) {
    await insertToken({
      id: `${label}-live`,
      userId,
      workspaceId: inWorkspaceId,
      hash: `${label}-live`,
      prefix: "cdn_pat_live",
    });
    await insertToken({
      id: `${label}-revoked`,
      userId,
      workspaceId: inWorkspaceId,
      hash: `${label}-revoked`,
      prefix: "cdn_pat_dead",
      revokedAt: new Date(1_760_000_000_000),
    });
    await createDb(d1)
      .insert(calendarFeedToken)
      .values({
        id: `${label}-feed`,
        userId,
        workspaceId: inWorkspaceId,
        tokenHash: `${label}-feed`,
        createdAt: new Date(),
      });
  }

  async function storedTokens() {
    const { results } = await d1
      .prepare(
        "SELECT * FROM api_token WHERE userId IN ('former-member', 'current-member') ORDER BY id"
      )
      .all<{ id: string; revokedAt: number | null }>();
    return results;
  }

  async function storedFeedIds(): Promise<string[]> {
    const { results } = await d1
      .prepare("SELECT id FROM calendar_feed_token ORDER BY id")
      .all<{ id: string }>();
    return results.map((row) => row.id);
  }

  beforeAll(async () => {
    await seedUser(d1, FORMER_MEMBER);
    await seedUser(d1, MEMBER);
    leftWorkspaceId = await seedWorkspace(d1, TEST_USER.id, { slug: "left-workspace" });
    currentWorkspaceId = await seedWorkspace(d1, TEST_USER.id, { slug: "current-workspace" });
    await seedWorkspaceMember(d1, leftWorkspaceId, MEMBER.id, "member");
    await seedWorkspaceMember(d1, currentWorkspaceId, FORMER_MEMBER.id, "member");

    await seedCredentials(FORMER_MEMBER.id, leftWorkspaceId, "left");
    await seedCredentials(FORMER_MEMBER.id, currentWorkspaceId, "still-in");
    await seedCredentials(MEMBER.id, leftWorkspaceId, "colleague");
  });

  it("ends only credentials without a membership, and changes nothing when run again", async () => {
    const before = await storedTokens();
    const startedAt = Math.floor(Date.now() / 1000);

    await runMigration();

    const after = await storedTokens();
    const ended = after.find((token) => token.id === "left-live");
    expect(ended?.revokedAt).toBeGreaterThanOrEqual(startedAt);
    expect(ended?.revokedAt).toBeLessThanOrEqual(Math.ceil(Date.now() / 1000));
    expect(after).toEqual(
      before.map((token) =>
        token.id === "left-live" ? { ...token, revokedAt: ended?.revokedAt } : token
      )
    );
    expect(await storedFeedIds()).toEqual(["colleague-feed", "still-in-feed"]);

    await d1.prepare("UPDATE api_token SET revokedAt = 1770000000 WHERE id = 'left-live'").run();
    const settled = await storedTokens();
    await runMigration();
    expect(await storedTokens()).toEqual(settled);
    expect(await storedFeedIds()).toEqual(["colleague-feed", "still-in-feed"]);
  });
});

describe("bumpLastUsedAt", () => {
  it("updates lastUsedAt on the token row", async () => {
    const { hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const tokenId = await insertToken({ hash, prefix });

    const db = createDb(d1);
    const c = {
      get: (key: string) => (key === "db" ? db : undefined),
      get executionCtx() {
        throw new Error("no execution context");
      },
    } as unknown as Context<AppEnv>;

    bumpLastUsedAt(c, tokenId);

    await new Promise((r) => setTimeout(r, 10));

    const [row] = await db.select().from(apiToken).where(eq(apiToken.id, tokenId));
    expect(row.lastUsedAt).not.toBeNull();
    expect(row.lastUsedAt instanceof Date).toBe(true);
  });

  it("does not throw when the DB query fails", async () => {
    const fakeDb = {
      update: () => {
        throw new Error("boom");
      },
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const c = {
      req: { url: "http://localhost/api/tasks", path: "/api/tasks" },
      get: (key: string) => (key === "db" ? fakeDb : undefined),
      get executionCtx() {
        throw new Error("no execution context");
      },
    } as unknown as Context<AppEnv>;

    expect(() => bumpLastUsedAt(c, "tok-nonexistent")).not.toThrow();

    await new Promise((r) => setTimeout(r, 10));

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
