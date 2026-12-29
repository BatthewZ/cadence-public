/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
import { createAuth } from "../../lib/auth";
import { authSessionMiddleware } from "../../middleware/auth";
import routes from "../../routes";
import {
  createTestD1,
  seedInvitation,
  seedUser,
  seedWorkspace,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let patAcceptWsId: string;
let cookieAcceptWsId: string;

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
    env.BETTER_AUTH_URL = "https://cadence.example.com";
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
  const headers: Record<string, string> = { Authorization: `Bearer ${plaintext}` };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

async function mintPat(app: Hono<AppEnv>, scopes: string[]): Promise<string> {
  const res = await app.request(
    cookieRequest("POST", `/workspaces/${workspaceId}/api-tokens`, {
      name: "invite-link probe",
      scopes,
      projectScope: "all",
    })
  );
  expect(res.status).toBe(201);
  const body = await res.json<{ token: { plaintext: string } }>();
  return body.token.plaintext;
}

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1, TEST_USER);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  await seedInvitation(d1, workspaceId, {
    id: "e2e-link-inv",
    email: "e2e-invitee@example.com",
    invitedBy: TEST_USER.id,
    token: "e2e-secret-invite-token",
    status: "pending",
  });

  await seedUser(d1, TEST_USER_2);
  patAcceptWsId = await seedWorkspace(d1, TEST_USER_2.id, { name: "PAT Accept WS" });
  await seedInvitation(d1, patAcceptWsId, {
    id: "e2e-pat-accept-inv",
    email: TEST_USER.email,
    invitedBy: TEST_USER_2.id,
    token: "e2e-pat-accept-token",
    status: "pending",
  });
  cookieAcceptWsId = await seedWorkspace(d1, TEST_USER_2.id, { name: "Cookie Accept WS" });
  await seedInvitation(d1, cookieAcceptWsId, {
    id: "e2e-cookie-accept-inv",
    email: TEST_USER.email,
    invitedBy: TEST_USER_2.id,
    token: "e2e-cookie-accept-token",
    status: "pending",
  });
});

afterAll(async () => {
  await dispose();
});

beforeEach(() => {
  installCookieAuthMock();
  mockEmailSend.mockClear();
});

describe("E2E: invitation token disclosure boundaries", () => {
  it("serves the invite link to a cookie-authenticated owner", async () => {
    const app = buildE2EApp();
    const res = await app.request(
      cookieRequest("GET", `/workspaces/${workspaceId}/invitations/e2e-link-inv/link`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ url: string }>();
    expect(body.url).toBe("https://cadence.example.com/invite/e2e-secret-invite-token");
  });

  it("refuses the invite link to a PAT, even one minted by the workspace owner", async () => {
    const app = buildE2EApp();
    const plaintext = await mintPat(app, ["workspace:read", "invitation:write"]);

    const res = await app.request(
      patRequest(plaintext, "GET", `/workspaces/${workspaceId}/invitations/e2e-link-inv/link`)
    );

    expect(res.status).toBe(403);
    expect(await res.clone().text()).not.toContain("e2e-secret-invite-token");
    expect((await res.json<{ error: string }>()).error).toBe(
      "API tokens cannot retrieve invitation links"
    );
  });

  it("never returns the raw token from the admin invitation list, on either auth path", async () => {
    const app = buildE2EApp();
    const plaintext = await mintPat(app, ["workspace:read", "invitation:write"]);

    for (const req of [
      cookieRequest("GET", `/workspaces/${workspaceId}/invitations`),
      patRequest(plaintext, "GET", `/workspaces/${workspaceId}/invitations`),
    ]) {
      const res = await app.request(req);
      expect(res.status).toBe(200);
      const raw = await res.text();
      expect(raw).not.toContain("e2e-secret-invite-token");
      const body = JSON.parse(raw) as { invitations: Record<string, unknown>[] };
      expect(body.invitations.length).toBeGreaterThan(0);
      for (const inv of body.invitations) {
        expect(inv).not.toHaveProperty("token");
      }
    }
  });
});

describe("E2E: listing your pending invitations is closed to machine credentials", () => {
  it("serves the pending list to a cookie session, across workspaces", async () => {
    const app = buildE2EApp();
    const res = await app.request(cookieRequest("GET", "/invitations/pending"));

    expect(res.status).toBe(200);
    const body = await res.json<{ invitations: { workspace: { id: string } }[] }>();
    expect(body.invitations.map((i) => i.workspace.id).sort()).toEqual(
      [patAcceptWsId, cookieAcceptWsId].sort()
    );
  });

  it("refuses a PAT, disclosing no workspace it is not bound to", async () => {
    const app = buildE2EApp();
    const plaintext = await mintPat(app, ["workspace:read", "invitation:write"]);

    const res = await app.request(patRequest(plaintext, "GET", "/invitations/pending"));

    expect(res.status).toBe(403);
    const text = await res.clone().text();
    expect(text).not.toContain(patAcceptWsId);
    expect(text).not.toContain(cookieAcceptWsId);
    expect((await res.json<{ error: string }>()).error).toBe("API tokens cannot list invitations");
  });
});

describe("E2E: accepting an invitation is closed to machine credentials", () => {
  it("refuses a PAT, granting no membership and consuming no invitation", async () => {
    const app = buildE2EApp();
    const plaintext = await mintPat(app, ["task:read"]);

    const res = await app.request(
      patRequest(plaintext, "POST", "/invitations/accept", {
        token: "e2e-pat-accept-token",
      })
    );

    expect(res.status).toBe(403);
    expect((await res.clone().json<{ error: string }>()).error).toBe(
      "API tokens cannot accept invitations"
    );

    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(patAcceptWsId, TEST_USER.id)
      .first<{ id: string }>();
    expect(membership).toBeNull();

    const inv = await d1
      .prepare("SELECT status, acceptedAt FROM invitation WHERE id = ?")
      .bind("e2e-pat-accept-inv")
      .first<{ status: string; acceptedAt: number | null }>();
    expect(inv?.status).toBe("pending");
    expect(inv?.acceptedAt).toBeNull();
  });

  it("still accepts for a cookie session, writing the membership row", async () => {
    const app = buildE2EApp();
    const res = await app.request(
      cookieRequest("POST", "/invitations/accept", {
        token: "e2e-cookie-accept-token",
      })
    );

    expect(res.status).toBe(200);
    expect((await res.json<{ workspaceId: string }>()).workspaceId).toBe(cookieAcceptWsId);

    const membership = await d1
      .prepare("SELECT role FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(cookieAcceptWsId, TEST_USER.id)
      .first<{ role: string }>();
    expect(membership?.role).toBe("member");

    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("e2e-cookie-accept-inv")
      .first<{ status: string }>();
    expect(inv?.status).toBe("accepted");
  });
});

describe("E2E: invitation creation is rate limited", () => {
  it("carries the invite-create limiter on the production route", async () => {
    const app = buildE2EApp();
    const res = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/invitations`, {
        email: "ratelimit-probe@example.com",
      })
    );

    expect(res.status).toBe(201);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("20");
    expect(res.headers.get("X-RateLimit-Reset")).toBeTruthy();
  });
});
