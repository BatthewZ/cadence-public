/// <reference types="@cloudflare/workers-types" />
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/auth")>()),
  createAuth: vi.fn(),
  resetAuthCache: vi.fn(),
}));

import { createDb } from "../../db";
import { account, apiToken, idempotencyKey, session, user, workspace } from "../../db/schema";
import {
  ACCOUNT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  WRITE_ERROR_CODES,
} from "../../shared/constants/offline-sync";
import type { AppBindings, AppEnv } from "../env";
import worker from "../index";
import { generateApiToken, newApiTokenId, TOKEN_PREFIX } from "../lib/api-tokens";
import { createAuth, resetAuthCache } from "../lib/auth";
import { hashPassword } from "../lib/password";
import {
  createTestD1,
  seedUser,
  seedWorkspace,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";
import { authSessionMiddleware } from "./auth";

const mockCreateAuth = vi.mocked(createAuth);

function createApp() {
  const app = new Hono();

  app.use("*", authSessionMiddleware as never);
  app.get("/test", (c) => {
    const user = c.get("user" as never);
    const session = c.get("session" as never);
    return c.json({ user, session });
  });

  return app;
}

function requestWithCookie(path: string): Request {
  return new Request(`http://localhost${path}`, {
    headers: { cookie: "better-auth.session_token=test-token" },
  });
}

describe("authSessionMiddleware", () => {
  beforeEach(() => {
    vi.mocked(resetAuthCache).mockClear();
    mockCreateAuth.mockReset();
  });

  it("skips getSession and sets null user/session when no cookie or auth header is present", async () => {
    const app = createApp();
    const res = await app.request("/test");

    expect(res.status).toBe(200);
    const body = await res.json<{ user: null; session: null }>();
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();

    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("sets user and session when getSession returns a session", async () => {
    const fakeUser = { id: "1", email: "test@example.com", name: "Test" };
    const fakeSession = { id: "s1", expiresAt: new Date() };

    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: fakeUser,
          session: fakeSession,
        }),
      },
    } as never);

    const app = createApp();
    const res = await app.request(requestWithCookie("/test"));

    expect(res.status).toBe(200);
    const body = await res.json<{ user: typeof fakeUser; session: typeof fakeSession }>();
    expect(body.user).toEqual(fakeUser);
    expect(body.session).toMatchObject({ id: "s1" });
  });

  it("sets user and session to null when getSession returns null", async () => {
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue(null),
      },
    } as never);

    const app = createApp();
    const res = await app.request(requestWithCookie("/test"));

    expect(res.status).toBe(200);
    const body = await res.json<{ user: null; session: null }>();
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();
  });

  it("reports a failed session lookup without the credential in the URL", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const invitationToken = crypto.randomUUID();
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockRejectedValue(new Error(`lookup failed for ${invitationToken}`)),
      },
    } as never);

    await createApp().request(requestWithCookie(`/api/invitations/${invitationToken}`));

    const reported = errorSpy.mock.calls.flat().join("\n");
    errorSpy.mockRestore();
    expect(reported).toContain("/api/invitations/:token");
    expect(reported).toContain("lookup failed for");
    expect(reported).not.toContain(invitationToken);
  });

  it("falls back to null user/session when getSession throws (stale/corrupt cookie)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockRejectedValue(new Error("D1_ERROR: no such table: session")),
      },
    } as never);

    const app = createApp();
    const res = await app.request(requestWithCookie("/test"));

    expect(res.status).toBe(200);
    const body = await res.json<{ user: null; session: null }>();
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();

    expect(errorSpy).toHaveBeenCalledOnce();
    const logged = JSON.parse(errorSpy.mock.calls[0][0] as string) as {
      level: string;
      middleware: string;
    };
    expect(logged.level).toBe("error");
    expect(logged.middleware).toBe("authSession");

    errorSpy.mockRestore();
  });

  it("calls next() in both cases — handler is always reached", async () => {
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue(null),
      },
    } as never);

    const app = createApp();
    const res = await app.request(requestWithCookie("/test"));

    expect(res.status).toBe(200);
  });

  it("calls next() when early-exiting due to missing credentials", async () => {
    const app = createApp();
    const res = await app.request("/test");

    expect(res.status).toBe(200);
  });

  it("proceeds to getSession when authorization header is present (no cookie)", async () => {
    const fakeUser = { id: "2", email: "bearer@example.com", name: "Bearer" };
    const fakeSession = { id: "s2", expiresAt: new Date() };

    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: fakeUser,
          session: fakeSession,
        }),
      },
    } as never);

    const app = createApp();
    const req = new Request("http://localhost/test", {
      headers: { authorization: "Bearer some-token" },
    });
    const res = await app.request(req);

    expect(res.status).toBe(200);
    expect(mockCreateAuth).toHaveBeenCalled();
    const body = await res.json<{ user: typeof fakeUser; session: typeof fakeSession }>();
    expect(body.user).toEqual(fakeUser);
  });
});

describe("authSessionMiddleware — PAT authentication", () => {
  let d1: D1Database;
  let dispose: () => Promise<void>;
  let workspaceId: string;

  beforeAll(async () => {
    const result = await createTestD1();
    d1 = result.d1;
    dispose = result.dispose;

    await seedUser(d1, TEST_USER);
    workspaceId = await seedWorkspace(d1, TEST_USER.id);
  });

  afterAll(async () => {
    await dispose();
  });

  beforeEach(() => {
    vi.mocked(resetAuthCache).mockClear();
    mockCreateAuth.mockReset();
  });

  async function insertToken(opts: {
    hash: string;
    prefix: string;
    expiresAt?: Date | null;
    revokedAt?: Date | null;
    revokeAt?: Date | null;
  }): Promise<string> {
    const db = createDb(d1);
    const id = newApiTokenId();
    await db.insert(apiToken).values({
      id,
      userId: TEST_USER.id,
      workspaceId,
      name: "Test PAT",
      tokenHash: opts.hash,
      tokenPrefix: opts.prefix,
      scopes: JSON.stringify(["task:read"]),
      projectScope: "all",
      projectIds: null,
      expiresAt: opts.expiresAt ?? null,
      revokedAt: opts.revokedAt ?? null,
      revokeAt: opts.revokeAt ?? null,
      createdAt: new Date(),
    });
    return id;
  }

  function createPatApp() {
    const app = new Hono<AppEnv>();

    app.use("*", async (c, next) => {
      c.set("requestId", "test-request-id");
      await next();
    });

    app.use("*", async (c, next) => {
      if (!c.env) {
        (c as unknown as { env: Record<string, unknown> }).env = {};
      }
      (c.env as Record<string, unknown>).DB = d1;
      (c.env as Record<string, unknown>).TOKEN_HASH_PEPPER = TEST_TOKEN_HASH_PEPPER;
      c.set("db", createDb(d1));
      await next();
    });

    app.use("*", authSessionMiddleware);

    app.get("/test", (c) => {
      return c.json({
        user: c.get("user"),
        session: c.get("session"),
        apiToken: c.get("apiToken"),
        workspaceMembership: c.get("workspaceMembership"),
      });
    });

    return app;
  }

  function patRequest(plaintext: string): Request {
    return new Request("http://localhost/test", {
      headers: { authorization: `Bearer ${plaintext}` },
    });
  }

  it("authenticates a valid PAT: 200, user is set, apiToken is set, session is null", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({ hash, prefix });

    const app = createPatApp();
    const res = await app.request(patRequest(plaintext));

    expect(res.status).toBe(200);
    const body = await res.json<{
      user: { id: string; email: string } | null;
      session: unknown;
      apiToken: { id: string; tokenHash: string } | null;
    }>();

    expect(body.user).not.toBeNull();
    expect(body.user?.id).toBe(TEST_USER.id);
    expect(body.user?.email).toBe(TEST_USER.email);
    expect(body.session).toBeNull();
    expect(body.apiToken).not.toBeNull();
    expect(body.apiToken?.tokenHash).toBe(hash);

    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("pre-caches workspaceMembership so the authorize middleware skips a DB lookup", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({ hash, prefix });

    const app = createPatApp();
    const res = await app.request(patRequest(plaintext));

    expect(res.status).toBe(200);
    const body = await res.json<{
      workspaceMembership: {
        id: string;
        workspaceId: string;
        role: string;
      } | null;
    }>();

    expect(body.workspaceMembership).not.toBeNull();
    expect(body.workspaceMembership?.workspaceId).toBe(workspaceId);
    expect(body.workspaceMembership?.role).toBe("owner");
  });

  it("updates lastUsedAt on the token row (fire-and-forget bumpLastUsedAt)", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    const tokenId = await insertToken({ hash, prefix });

    const db = createDb(d1);
    const [before] = await db.select().from(apiToken).where(eq(apiToken.id, tokenId));
    expect(before.lastUsedAt).toBeNull();

    const app = createPatApp();
    const res = await app.request(patRequest(plaintext));
    expect(res.status).toBe(200);

    await new Promise((r) => setTimeout(r, 10));

    const [after] = await db.select().from(apiToken).where(eq(apiToken.id, tokenId));
    expect(after.lastUsedAt).not.toBeNull();
    expect(after.lastUsedAt instanceof Date).toBe(true);
  });

  it("rejects an expired PAT with 401 Invalid API token", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const app = createPatApp();
    const res = await app.request(patRequest(plaintext));

    expect(res.status).toBe(401);
    const body = await res.json<{ error: string; requestId: string }>();
    expect(body.error).toBe("Invalid API token");
    expect(body.requestId).toBe("test-request-id");

    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("rejects a revoked PAT with 401", async () => {
    const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
    await insertToken({
      hash,
      prefix,
      revokedAt: new Date(Date.now() - 1000),
    });

    const app = createPatApp();
    const res = await app.request(patRequest(plaintext));

    expect(res.status).toBe(401);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invalid API token");
    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("answers a PAT past its revokeAt exactly as it answers a revoked one, with no sweep run", async () => {
    const past = new Date(Date.now() - 60_000);
    const answers = await Promise.all(
      [{ revokedAt: past }, { revokeAt: past }].map(async (state) => {
        const { plaintext, hash, prefix } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
        await insertToken({ hash, prefix, ...state });
        const res = await createPatApp().request(patRequest(plaintext));
        return { status: res.status, body: await res.json() };
      })
    );

    expect(answers[0].status).toBe(401);
    expect(answers[1]).toEqual(answers[0]);
    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("rejects a malformed PAT (correct prefix but no matching row) with 401 — does NOT fall through to cookie auth", async () => {
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: { id: "downgraded", email: "x@x", name: "x" },
          session: { id: "session-downgrade" },
        }),
      },
    } as never);

    const malformed = `${TOKEN_PREFIX}short`;
    const app = createPatApp();
    const res = await app.request(
      new Request("http://localhost/test", {
        headers: {
          authorization: `Bearer ${malformed}`,
          cookie: "better-auth.session_token=valid-cookie",
        },
      })
    );

    expect(res.status).toBe(401);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invalid API token");

    expect(mockCreateAuth).not.toHaveBeenCalled();
  });

  it("falls through to better-auth for non-PAT bearers (e.g. session bearer plugin)", async () => {
    const fakeUser = { id: "fb", email: "fb@example.com", name: "Fallback" };
    const fakeSession = { id: "sfb", expiresAt: new Date() };
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: fakeUser,
          session: fakeSession,
        }),
      },
    } as never);

    const app = createPatApp();
    const res = await app.request(
      new Request("http://localhost/test", {
        headers: { authorization: "Bearer some-non-pat-bearer" },
      })
    );

    expect(res.status).toBe(200);
    expect(mockCreateAuth).toHaveBeenCalled();
    const body = await res.json<{
      user: typeof fakeUser | null;
      apiToken: unknown;
    }>();
    expect(body.user).toEqual(fakeUser);
    expect(body.apiToken).toBeNull();
  });

  it("sets apiToken to null on cookie-authenticated requests", async () => {
    mockCreateAuth.mockReturnValue({
      api: {
        getSession: vi.fn().mockResolvedValue({
          user: { id: TEST_USER.id, email: TEST_USER.email, name: TEST_USER.name },
          session: { id: "s-cookie" },
        }),
      },
    } as never);

    const app = createPatApp();
    const res = await app.request(
      new Request("http://localhost/test", {
        headers: { cookie: "better-auth.session_token=valid" },
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ apiToken: unknown }>();
    expect(body.apiToken).toBeNull();
  });

  it("sets apiToken to null on the no-credentials early-exit branch", async () => {
    const app = createPatApp();
    const res = await app.request(new Request("http://localhost/test"));

    expect(res.status).toBe(200);
    const body = await res.json<{
      user: null;
      session: null;
      apiToken: null;
    }>();
    expect(body.user).toBeNull();
    expect(body.session).toBeNull();
    expect(body.apiToken).toBeNull();
  });
});

describe("a request meant for one account, sent with another account's session", () => {
  const BASE_URL = "http://localhost:8787";
  const PASSWORD = "correct-horse-battery";
  const [accountA, accountB] = [TEST_USER, TEST_USER_2];
  let env: AppBindings;
  let d1: D1Database;
  let dispose: () => Promise<void>;
  let sessionOfB: string;
  let clientIp: string;

  const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    worker.fetch(
      new Request(`${BASE_URL}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
          "cf-connecting-ip": clientIp,
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env
    );

  const signedInUser = async () => {
    const res = await send("GET", "/api/auth/get-session?disableCookieCache=true", {
      Cookie: sessionOfB,
    });
    return (await res.json<{ user: { id: string } } | null>())?.user.id;
  };

  const signInAsB = (headers: Record<string, string> = {}) =>
    send("POST", "/api/auth/sign-in/email", headers, {
      email: accountB.email,
      password: PASSWORD,
    });

  beforeEach(async () => {
    const actual = await vi.importActual<typeof import("../lib/auth")>("../lib/auth");
    actual.resetAuthCache();
    clientIp = `rate-limited-alone-${crypto.randomUUID()}`;
    mockCreateAuth.mockReset().mockImplementation(actual.createAuth);
    ({ d1, dispose } = await createTestD1());
    env = {
      DB: d1,
      BETTER_AUTH_URL: BASE_URL,
      BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-to-use",
      TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER,
    } as unknown as AppBindings;
    await seedUser(d1, accountA);
    await seedUser(d1, { ...accountB, emailVerified: true });
    const now = new Date();
    await createDb(d1)
      .insert(account)
      .values({
        id: "credential-b",
        accountId: accountB.id,
        providerId: "credential",
        userId: accountB.id,
        password: await hashPassword(PASSWORD),
        createdAt: now,
        updatedAt: now,
      });
    const res = await signInAsB();
    expect(res.status).toBe(200);
    sessionOfB = res.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
    expect(await signedInUser()).toBe(accountB.id);
  });

  afterEach(async () => {
    await dispose();
  });

  const userIds = async () => (await createDb(d1).select().from(user)).map(({ id }) => id).sort();

  it.each(["/api/auth/delete-user", "/api/auth/sign-out"])(
    "%s is refused, and the signed-in account and its session survive",
    async (path) => {
      const res = await send(
        "POST",
        path,
        { Cookie: sessionOfB, [ACCOUNT_HEADER]: accountA.id },
        {}
      );

      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: WRITE_ERROR_CODES.accountMismatch });
      expect(await userIds()).toEqual([accountB.id, accountA.id].sort());
      expect(await createDb(d1).select().from(session)).toHaveLength(1);
      expect(await signedInUser()).toBe(accountB.id);
    }
  );

  it.each([
    ["without the header", {}],
    ["naming the signed-in account", { [ACCOUNT_HEADER]: accountB.id }],
  ])("deletes the signed-in account when asked %s", async (_name, headers) => {
    const res = await send("POST", "/api/auth/delete-user", { Cookie: sessionOfB, ...headers }, {});
    expect(res.status).toBe(200);
    expect(await userIds()).toEqual([accountA.id]);
  });

  describe("when the session lookup fails once", () => {
    async function sendWithFailedLookup(path: string, headers: Record<string, string>) {
      const { createAuth: actualCreateAuth } =
        await vi.importActual<typeof import("../lib/auth")>("../lib/auth");
      const auth = actualCreateAuth(env);
      const handler = vi.spyOn(auth, "handler");
      vi.spyOn(auth.api, "getSession").mockRejectedValueOnce(new Error("D1_ERROR: network lost"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await send("POST", path, { Cookie: sessionOfB, ...headers }, {});
      return { res, handler };
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each(["/api/auth/delete-user", "/api/auth/sign-out"])(
      "%s naming an account is refused before Better Auth sees it",
      async (path) => {
        const { res, handler } = await sendWithFailedLookup(path, {
          [ACCOUNT_HEADER]: accountA.id,
        });

        expect(res.status).toBe(503);
        expect(handler).not.toHaveBeenCalled();
        expect(await userIds()).toEqual([accountB.id, accountA.id].sort());
        expect(await createDb(d1).select().from(session)).toHaveLength(1);
      }
    );

    it("delete-user without the header goes ahead as before", async () => {
      const { res, handler } = await sendWithFailedLookup("/api/auth/delete-user", {});

      expect(res.status).toBe(200);
      expect(handler).toHaveBeenCalledOnce();
      expect(await userIds()).toEqual([accountA.id]);
    });

    it("sign-out without the header goes ahead as before", async () => {
      const { res, handler } = await sendWithFailedLookup("/api/auth/sign-out", {});

      expect(res.status).toBe(200);
      expect(handler).toHaveBeenCalledOnce();
      expect(await createDb(d1).select().from(session)).toEqual([]);
    });
  });

  const createWorkspace = (headers: Record<string, string>) =>
    send(
      "POST",
      "/api/workspaces",
      { Cookie: sessionOfB, [IDEMPOTENCY_KEY_HEADER]: "key-1", ...headers },
      { name: "Meant for A", slug: "meant-for-a" }
    );

  it("applies no write and keeps no idempotency key", async () => {
    const res = await createWorkspace({ [ACCOUNT_HEADER]: accountA.id });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: WRITE_ERROR_CODES.accountMismatch });
    expect(await createDb(d1).select().from(workspace)).toEqual([]);
    expect(await createDb(d1).select().from(idempotencyKey)).toEqual([]);
  });

  it("applies the same write when the header is absent or names the signed-in account", async () => {
    expect((await createWorkspace({})).status).toBe(201);
    const replay = await createWorkspace({ [ACCOUNT_HEADER]: accountB.id });
    expect(replay.status).toBe(201);
    expect(await createDb(d1).select().from(workspace)).toHaveLength(1);
  });

  it("refuses reads", async () => {
    const read = (headers: Record<string, string>) =>
      send("GET", "/api/workspaces", { Cookie: sessionOfB, ...headers });
    expect((await read({ [ACCOUNT_HEADER]: accountA.id })).status).toBe(409);
    expect((await read({})).status).toBe(200);
  });

  it("answers as before when nobody is signed in: 401, and signing in works", async () => {
    const forA = { [ACCOUNT_HEADER]: accountA.id };
    expect((await send("GET", "/api/workspaces", forA)).status).toBe(401);
    expect((await signInAsB(forA)).status).toBe(200);
  });
});
