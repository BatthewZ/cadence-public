/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/auth", () => ({
  createAuth: vi.fn(),
  resolveAllowedOrigin: (origin: string | undefined) => origin ?? null,
  resetAuthCache: vi.fn(),
}));

type EmailMessage = { to: string; from?: string; subject: string; html: string; text?: string };
const mockEmailSend = vi.fn<(msg: EmailMessage) => Promise<{ id: string }>>(() =>
  Promise.resolve({ id: "test-email-id" })
);
vi.mock("../../lib/email", () => ({
  createEmailService: vi.fn(() => ({ send: mockEmailSend })),
}));

import { createDb } from "../../../db";
import type { AppEnv } from "../../env";
import { TOKEN_PREFIX } from "../../lib/api-tokens";
import { createAuth } from "../../lib/auth";
import { authSessionMiddleware } from "../../middleware/auth";
import routes from "../../routes";
import { processScheduledTokenRevocations } from "../../scheduled/api-token-revocation";
import {
  createTestD1,
  seedProject,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let otherWorkspaceId: string;
let memberOnlyWorkspaceId: string;
let projectInPrimary: string;
let otherProjectInPrimary: string;

const mockCreateAuth = vi.mocked(createAuth);

function installCookieAuthMock() {
  mockCreateAuth.mockImplementation(
    () =>
      ({
        api: {
          getSession: vi.fn(({ headers }: { headers: Headers }) => {
            const cookie = headers.get("cookie") ?? "";
            if (!cookie.includes("better-auth.session_token=")) {
              return Promise.resolve(null);
            }
            return Promise.resolve({
              user: { ...TEST_USER },
              session: {
                id: "test-session-id",
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
              },
            });
          }),
        },
      }) as never
  );
}

function buildE2EApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    if (!c.env) {
      (c as unknown as { env: Record<string, unknown> }).env = {};
    }
    const env = c.env as Record<string, unknown>;
    env.DB = d1;
    env.BETTER_AUTH_SECRET = "test-secret";
    env.BETTER_AUTH_URL = "http://localhost";
    env.TOKEN_HASH_PEPPER = TEST_TOKEN_HASH_PEPPER;
    c.set("db", createDb(d1));
    c.set("requestId", "test-request-id");
    await next();
  });

  app.use("*", authSessionMiddleware);
  app.route("/", routes);
  return app;
}

function cookieRequest(method: string, path: string, body?: unknown): Request {
  const headers: Record<string, string> = {
    cookie: "better-auth.session_token=test-session-token",
  };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

function patRequest(plaintext: string, method: string, path: string, body?: unknown): Request {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${plaintext}`,
  };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  otherWorkspaceId = await seedWorkspace(d1, TEST_USER.id, {
    slug: "other-ws",
    name: "Other Workspace",
  });
  projectInPrimary = await seedProject(d1, workspaceId, { name: "Primary P" });
  otherProjectInPrimary = await seedProject(d1, workspaceId, {
    name: "Sibling P",
  });
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

  memberOnlyWorkspaceId = await seedWorkspace(d1, TEST_USER_2.id, {
    slug: "member-only-ws",
    name: "Member Only Workspace",
  });
  await seedWorkspaceMember(d1, memberOnlyWorkspaceId, TEST_USER.id, "member");
});

afterAll(async () => {
  await dispose();
});

beforeEach(() => {
  installCookieAuthMock();
  mockEmailSend.mockClear();
});

afterEach(async () => {
  await d1.prepare("DELETE FROM api_token").run();
});

describe("E2E: full lifecycle", () => {
  it("mints via cookie, authenticates with the plaintext, then revokes and rejects further use", async () => {
    const app = buildE2EApp();

    const mintRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Lifecycle test",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );
    expect(mintRes.status).toBe(201);
    const minted = await mintRes.json<{
      token: { id: string; plaintext: string };
    }>();
    expect(minted.token.plaintext).toMatch(/^cdn_pat_/);

    const listRes = await app.request(patRequest(minted.token.plaintext, "GET", "/workspaces"));
    expect(listRes.status).toBe(200);

    const revokeRes = await app.request(
      cookieRequest("DELETE", `/workspaces/${workspaceId}/api-tokens/${minted.token.id}`)
    );
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await app.request(patRequest(minted.token.plaintext, "GET", "/workspaces"));
    expect(afterRevoke.status).toBe(401);
  });
});

describe("E2E: rotation flow with grace period", () => {
  it("rotates, both tokens work during grace, sweep revokes the old after revokeAt elapses", async () => {
    const app = buildE2EApp();

    const mintRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Rotation original",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );
    expect(mintRes.status).toBe(201);
    const original = await mintRes.json<{
      token: { id: string; plaintext: string };
    }>();
    const plaintextA = original.token.plaintext;

    const rotateRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens/${original.token.id}/rotate`)
    );
    expect(rotateRes.status).toBe(201);
    const rotated = await rotateRes.json<{
      token: { id: string; plaintext: string };
    }>();
    const plaintextB = rotated.token.plaintext;
    expect(plaintextB).not.toBe(plaintextA);

    const aDuringGrace = await app.request(patRequest(plaintextA, "GET", "/workspaces"));
    expect(aDuringGrace.status).toBe(200);
    const bDuringGrace = await app.request(patRequest(plaintextB, "GET", "/workspaces"));
    expect(bDuringGrace.status).toBe(200);

    const oldRow = await d1
      .prepare("SELECT rotatedToId, revokeAt, revokedAt FROM api_token WHERE id = ?")
      .bind(original.token.id)
      .first<{ rotatedToId: string | null; revokeAt: number | null; revokedAt: number | null }>();
    expect(oldRow?.rotatedToId).toBe(rotated.token.id);
    expect(oldRow?.revokedAt).toBeNull();
    const expectedRevokeAtMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const revokeAtMs = (oldRow?.revokeAt ?? 0) * 1000;
    expect(revokeAtMs).toBeGreaterThan(expectedRevokeAtMs - 60_000);
    expect(revokeAtMs).toBeLessThan(expectedRevokeAtMs + 60_000);

    const pastSec = Math.floor(Date.now() / 1000) - 60;
    await d1
      .prepare("UPDATE api_token SET revokeAt = ? WHERE id = ?")
      .bind(pastSec, original.token.id)
      .run();

    const db = createDb(d1);
    const revoked = await processScheduledTokenRevocations(db);
    expect(revoked).toBe(1);

    const aAfterSweep = await app.request(patRequest(plaintextA, "GET", "/workspaces"));
    expect(aAfterSweep.status).toBe(401);
    const bAfterSweep = await app.request(patRequest(plaintextB, "GET", "/workspaces"));
    expect(bAfterSweep.status).toBe(200);
  });
});

describe("E2E: PAT lockout on token-management endpoints", () => {
  it("a narrowly-scoped PAT can read but cannot mint sibling tokens", async () => {
    const app = buildE2EApp();

    const mintRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Read-only",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );
    expect(mintRes.status).toBe(201);
    const minted = await mintRes.json<{ token: { plaintext: string } }>();

    const readRes = await app.request(patRequest(minted.token.plaintext, "GET", "/workspaces"));
    expect(readRes.status).toBe(200);

    const mintViaPatRes = await app.request(
      patRequest(minted.token.plaintext, "POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Pat cannot mint",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );
    expect(mintViaPatRes.status).toBe(403);
    const body = await mintViaPatRes.json<{ error: string }>();
    expect(body.error).toContain("API tokens cannot manage");
  });
});

describe("E2E: token issuance is owner/admin-only", () => {
  it("a plain member cannot mint a token", async () => {
    const app = buildE2EApp();

    const res = await app.request(
      cookieRequest("POST", `/workspaces/${memberOnlyWorkspaceId}/api-tokens`, {
        name: "Member should not get this",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );

    expect(res.status).toBe(403);
    const rows = await d1
      .prepare('SELECT COUNT(*) AS n FROM api_token WHERE "workspaceId" = ?')
      .bind(memberOnlyWorkspaceId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
    expect(mockEmailSend).not.toHaveBeenCalled();
  });

  it("a plain member cannot rotate, and the role gate fires before token lookup", async () => {
    const app = buildE2EApp();

    const res = await app.request(
      cookieRequest(
        "POST",
        `/workspaces/${memberOnlyWorkspaceId}/api-tokens/tok_does_not_exist/rotate`
      )
    );

    expect(res.status).toBe(403);
  });

  it("still lets a plain member list tokens, so they can audit and revoke their own", async () => {
    const app = buildE2EApp();

    const res = await app.request(
      cookieRequest("GET", `/workspaces/${memberOnlyWorkspaceId}/api-tokens`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ tokens: unknown[] }>();
    expect(body.tokens).toEqual([]);
  });

  it("still lets an owner mint in a workspace they own", async () => {
    const app = buildE2EApp();

    const res = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Owner may mint",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );

    expect(res.status).toBe(201);
  });
});

describe("E2E: workspace-scope guard", () => {
  it("a token bound to workspace A cannot act on workspace B", async () => {
    const app = buildE2EApp();

    const mintRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "WS-A token",
        scopes: ["workspace:read"],
        projectScope: "all",
      })
    );
    expect(mintRes.status).toBe(201);
    const minted = await mintRes.json<{ token: { plaintext: string } }>();

    const crossRes = await app.request(
      patRequest(minted.token.plaintext, "GET", `/workspaces/${otherWorkspaceId}`)
    );
    expect(crossRes.status).toBe(403);

    const sameRes = await app.request(
      patRequest(minted.token.plaintext, "GET", `/workspaces/${workspaceId}`)
    );
    expect(sameRes.status).toBe(200);
  });
});

describe("E2E: project-scope guard", () => {
  it("token with projectScope=selected only authorises the listed projects", async () => {
    const app = buildE2EApp();

    const mintRes = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
        name: "Selected project",
        scopes: ["project:read"],
        projectScope: "selected",
        projectIds: [projectInPrimary],
      })
    );
    expect(mintRes.status).toBe(201);
    const minted = await mintRes.json<{ token: { plaintext: string } }>();

    const allowed = await app.request(
      patRequest(minted.token.plaintext, "GET", `/projects/${projectInPrimary}`)
    );
    expect(allowed.status).toBe(200);

    const denied = await app.request(
      patRequest(minted.token.plaintext, "GET", `/projects/${otherProjectInPrimary}`)
    );
    expect(denied.status).toBe(403);
  });
});

describe("E2E: tampered token", () => {
  it("rejects a syntactically valid PAT prefix that does not exist in the DB", async () => {
    const app = buildE2EApp();

    const tampered = `${TOKEN_PREFIX}AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    expect(tampered).toMatch(/^cdn_pat_[A-Za-z0-9_-]{32}$/);

    const res = await app.request(patRequest(tampered, "GET", "/workspaces"));
    expect(res.status).toBe(401);
    const body = await res.json<{ error: string }>();
    expect(body.error).toContain("Invalid API token");
  });

  it("rejects a Bearer with the wrong prefix without falling through to cookie auth", async () => {
    const app = buildE2EApp();

    const res = await app.request(
      new Request(`http://localhost/workspaces`, {
        method: "GET",
        headers: { Authorization: "Bearer not-a-pat-token" },
      })
    );
    expect(res.status).toBe(401);
  });
});
