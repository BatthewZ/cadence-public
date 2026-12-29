import { format } from "node:util";

import { Hono } from "hono";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import type { AppBindings } from "../env";
import worker from "../index";
import { CALENDAR_FEED_TOKEN_PREFIX, mintToken } from "../lib/api-tokens";
import { resetAuthCache } from "../lib/auth";
import {
  createTestD1,
  seedInvitation,
  seedUser,
  seedWorkspace,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
} from "../test-utils";
import { requestLogger } from "./logger";

interface LogEntry {
  method: string;
  path: string;
  status: number;
  duration: number;
  userAgent: string | null;
  ip: string | null;
}

describe("requestLogger", () => {
  it("logs method, path, status, and duration as JSON", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.get("/test", (c) => c.json({ ok: true }));

    await app.request("/test");

    expect(logSpy).toHaveBeenCalledOnce();
    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.method).toBe("GET");
    expect(logged.path).toBe("/test");
    expect(logged.status).toBe(200);
    expect(typeof logged.duration).toBe("number");
    expect(logged.duration).toBeGreaterThanOrEqual(0);

    logSpy.mockRestore();
  });

  it("logs POST requests correctly", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.post("/submit", (c) => c.json({ created: true }, 201));

    const req = new Request("http://localhost/submit", { method: "POST" });
    await app.request(req);

    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.method).toBe("POST");
    expect(logged.path).toBe("/submit");
    expect(logged.status).toBe(201);

    logSpy.mockRestore();
  });

  it("includes user-agent when present", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.get("/test", (c) => c.json({ ok: true }));

    const req = new Request("http://localhost/test", {
      headers: { "User-Agent": "TestAgent/1.0" },
    });
    await app.request(req);

    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.userAgent).toBe("TestAgent/1.0");

    logSpy.mockRestore();
  });

  it("truncates user-agent to 128 characters", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.get("/test", (c) => c.json({ ok: true }));

    const longUA = "A".repeat(200);
    const req = new Request("http://localhost/test", {
      headers: { "User-Agent": longUA },
    });
    await app.request(req);

    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.userAgent).toBe("A".repeat(128));

    logSpy.mockRestore();
  });

  it("sets ip and userAgent to null when headers are missing", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.get("/test", (c) => c.json({ ok: true }));

    const req = new Request("http://localhost/test");
    req.headers.delete("user-agent");
    await app.request(req);

    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.ip).toBeNull();

    logSpy.mockRestore();
  });

  it("includes cf-connecting-ip when present", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.get("/test", (c) => c.json({ ok: true }));

    const req = new Request("http://localhost/test", {
      headers: { "cf-connecting-ip": "1.2.3.4" },
    });
    await app.request(req);

    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.ip).toBe("1.2.3.4");

    logSpy.mockRestore();
  });

  it("logs error responses from downstream handlers", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const app = new Hono();
    app.use("*", requestLogger);
    app.onError((_err, c) => c.json({ error: "fail" }, 500));
    app.get("/error", () => {
      throw new Error("boom");
    });

    await app.request("/error");

    expect(logSpy).toHaveBeenCalledOnce();
    const logged = JSON.parse(logSpy.mock.calls[0][0] as string) as LogEntry;
    expect(logged.method).toBe("GET");
    expect(logged.path).toBe("/error");
    expect(logged.status).toBe(500);

    logSpy.mockRestore();
  });
});

describe("credentials in request URLs", () => {
  const BASE_URL = "https://cadence.example.com";
  const RESET_TOKEN = "hB3kQ9sLw2ZxT7mNc4RvY8pD";
  const EMAIL_VERIFICATION = "eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImEifQ.c2lnbmF0dXJl";
  const SHARE_CODE = "zR81-kd02-PPq7-mmA3";

  let healthy: Awaited<ReturnType<typeof createTestD1>>;
  let broken: Awaited<ReturnType<typeof createTestD1>>;
  let feedToken: string;
  const invitationToken = crypto.randomUUID();

  const writeDataPoint = vi.fn();
  const consoleMethods = ["log", "info", "warn", "error", "debug"] as const;
  let consoleSpies: MockInstance<(...args: unknown[]) => void>[];

  beforeAll(async () => {
    [healthy, broken] = await Promise.all([createTestD1(), createTestD1()]);
    const minted = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
    feedToken = minted.plaintext;

    await seedUser(healthy.d1);
    const workspaceId = await seedWorkspace(healthy.d1, TEST_USER.id);
    await seedInvitation(healthy.d1, workspaceId, { token: invitationToken });
    await healthy.d1
      .prepare(
        "INSERT INTO calendar_feed_token (id, userId, workspaceId, tokenHash, createdAt) VALUES ('feed', ?, ?, ?, 0)"
      )
      .bind(TEST_USER.id, workspaceId, minted.hash)
      .run();
    await healthy.d1
      .prepare(
        "INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('reset', ?, ?, ?, 0, 0)"
      )
      .bind(`reset-password:${RESET_TOKEN}`, TEST_USER.id, Math.floor(Date.now() / 1000) + 3600)
      .run();

    for (const table of ["calendar_feed_token", "invitation", "verification"]) {
      await broken.d1.prepare(`DROP TABLE ${table}`).run();
    }
  });

  afterAll(async () => {
    await Promise.all([healthy.dispose(), broken.dispose()]);
  });

  beforeEach(() => {
    resetAuthCache();
    writeDataPoint.mockClear();
    consoleSpies = consoleMethods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    );
  });

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  async function visit(path: string, opts: { method?: string; db?: D1Database } = {}) {
    const pending: Promise<unknown>[] = [];
    const url = `${BASE_URL}${path}`;
    const res = await worker.fetch(
      new Request(url, { method: opts.method ?? "GET" }),
      {
        DB: opts.db ?? healthy.d1,
        ANALYTICS: { writeDataPoint },
        ASSETS: { fetch: () => Promise.reject(new Error(`could not fetch ${url}`)) },
        BETTER_AUTH_URL: BASE_URL,
        BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-to-use",
        TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER,
      } as unknown as AppBindings,
      {
        waitUntil: (work: Promise<unknown>) => pending.push(work),
        passThroughOnException: () => {},
      } as unknown as ExecutionContext
    );
    await Promise.all(pending);

    const logs = consoleSpies.flatMap((spy) => spy.mock.calls.map((args) => format(...args)));
    const dataPoints = writeDataPoint.mock.calls.map((args) => JSON.stringify(args));
    return { status: res.status, logs, dataPoints, recorded: [...logs, ...dataPoints].join("\n") };
  }

  describe.each([
    { route: "/api/calendar/feed", token: () => feedToken, success: 200, unknown: 404 },
    { route: "/api/invitations", token: () => invitationToken, success: 200, unknown: 404 },
    {
      route: "/api/auth/reset-password",
      token: () => RESET_TOKEN,
      success: 302,
      unknown: 404,
      query: "?callbackURL=%2Freset-password",
    },
  ])("$route/:token", ({ route, token, success, unknown, query = "" }) => {
    function expectRouteWithoutToken(visited: Awaited<ReturnType<typeof visit>>) {
      expect(visited.recorded).not.toContain(token());
      expect(visited.logs.join("\n")).toContain(`"path":"${route}/:token"`);
      expect(visited.dataPoints.join("\n")).toContain(`"${route}/:token"`);
    }

    it("is recorded without its token when it succeeds", async () => {
      const visited = await visit(`${route}/${token()}${query}`);

      expect(visited.status).toBe(success);
      expectRouteWithoutToken(visited);
    });

    it.each([
      ["a longer path", (path: string) => `${path}/extra`],
      ["a doubled slash", (path: string) => path.replace(`${route}/`, `${route}//`)],
      ["an encoded slash", (path: string) => path.replace(`${route}/`, `${route}%2F`)],
      [
        "another case",
        (path: string) => path.replace(route, `/api${route.slice(4).toUpperCase()}`),
      ],
    ])("is recorded without its token when %s matches no route", async (_, misspell) => {
      const visited = await visit(misspell(`${route}/${token()}`));

      expect(visited.status).toBe(unknown);
      expectRouteWithoutToken(visited);
    });

    it("is recorded without its token when the method is wrong", async () => {
      const visited = await visit(`${route}/${token()}`, { method: "DELETE" });

      expect(visited.status).toBe(404);
      expectRouteWithoutToken(visited);
    });

    it("is reported without its token when its query fails", async () => {
      const visited = await visit(`${route}/${token()}${query}`, { db: broken.d1 });

      expect(visited.status).toBe(500);
      expect(visited.recorded).toContain("Failed query: ");
      expect(visited.recorded).toContain("no such table");
      expectRouteWithoutToken(visited);
    });
  });

  it("is reported without the token when an error quotes it bare", async () => {
    const quoting = {
      prepare: () => {
        throw new Error(`gave up on ${invitationToken}`);
      },
    } as unknown as D1Database;

    const visited = await visit(`/api/invitations/${invitationToken}`, { db: quoting });

    expect(visited.status).toBe(500);
    expect(visited.recorded).toContain("gave up on [redacted]");
    expect(visited.recorded).not.toContain(invitationToken);
  });

  it("serves a feed URL ending in .ics without recording its token", async () => {
    const visited = await visit(`/api/calendar/feed/${feedToken}.ics`);

    expect(visited.status).toBe(200);
    expect(visited.recorded).not.toContain(feedToken);
  });

  it.each([
    ["/api/auth/verify-email", `token=${EMAIL_VERIFICATION}`, EMAIL_VERIFICATION],
    ["/api/health", `access=${SHARE_CODE}`, SHARE_CODE],
    ["/api/nowhere", `token=${SHARE_CODE}`, SHARE_CODE],
  ])("records %s without its query string", async (path, query, credential) => {
    const visited = await visit(`${path}?${query}`);

    expect(visited.recorded).toContain(path);
    expect(visited.recorded).not.toContain(credential);
  });

  it.each([
    ["an invitation link", () => `/invite/${invitationToken}`, () => invitationToken],
    ["a password reset link", () => `/reset-password?token=${RESET_TOKEN}`, () => RESET_TOKEN],
    ["an unnamed query value", () => `/shared?with=${SHARE_CODE}`, () => SHARE_CODE],
  ])(
    "reports a page that failed to load from %s without its credential",
    async (_, path, credential) => {
      const visited = await visit(path());

      expect(visited.status).toBe(500);
      expect(visited.recorded).toContain("could not fetch");
      expect(visited.recorded).not.toContain(credential());
    }
  );

  it.each([
    "/api/invitations/pending",
    "/api/auth/reset-password",
    "/api/workspaces/5f0c6b0e-8a53-4f0f-9d43-3f1f5a1a2b3c/invitations",
    "/api/workspaces/5f0c6b0e-8a53-4f0f-9d43-3f1f5a1a2b3c/calendar-feed",
  ])("still records %s in full", async (path) => {
    const visited = await visit(path);

    expect(visited.logs.join("\n")).toContain(`"path":"${path}"`);
    expect(visited.dataPoints.join("\n")).toContain(`"${path}"`);
  });
});
