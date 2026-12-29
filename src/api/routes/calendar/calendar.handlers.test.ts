/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/auth", () => ({
  createAuth: vi.fn(),
  resetAuthCache: vi.fn(),
  resolveAllowedOrigin: (origin: string | undefined) => origin ?? null,
}));

import { createDb } from "../../../db";
import type { AppEnv } from "../../env";
import {
  CALENDAR_FEED_TOKEN_PREFIX,
  hashToken,
  mintToken,
  TOKEN_PREFIX,
} from "../../lib/api-tokens";
import { createAuth } from "../../lib/auth";
import { authSessionMiddleware } from "../../middleware/auth";
import {
  createTestD1,
  makeTestUser,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import calendarRoutes from "./calendar.routes";

const DAY_MS = 24 * 60 * 60 * 1000;

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let foreignWorkspaceId: string;
let revocableWorkspaceId: string;
let projectId: string;
let taskGroupId: string;
let foreignProjectId: string;
let foreignTaskGroupId: string;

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

function buildApp(): Hono<AppEnv> {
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
  app.route("/", calendarRoutes);
  return app;
}

function cookieRequest(method: string, path: string): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { cookie: "better-auth.session_token=test-session-token" },
  });
}

function feedRequest(token: string): Request {
  return new Request(`http://localhost/calendar/feed/${token}`, {
    method: "GET",
  });
}

async function seedFeedToken(opts?: {
  userId?: string;
  workspaceId?: string;
}): Promise<{ plaintext: string; id: string }> {
  const { plaintext, hash } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
  const id = crypto.randomUUID();
  await d1
    .prepare(
      "INSERT INTO calendar_feed_token (id, userId, workspaceId, tokenHash, createdAt, lastUsedAt) VALUES (?, ?, ?, ?, ?, NULL)"
    )
    .bind(
      id,
      opts?.userId ?? TEST_USER.id,
      opts?.workspaceId ?? workspaceId,
      hash,
      Math.floor(Date.now() / 1000)
    )
    .run();
  return { plaintext, id };
}

async function setCompletedAt(taskId: string, when: Date): Promise<void> {
  await d1
    .prepare("UPDATE task SET completedAt = ? WHERE id = ?")
    .bind(Math.floor(when.getTime() / 1000), taskId)
    .run();
}

function unfold(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, "");
}

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id, {
    name: "Primary Workspace",
    slug: "primary-ws",
  });
  foreignWorkspaceId = await seedWorkspace(d1, TEST_USER_2.id, {
    name: "Foreign Workspace",
    slug: "foreign-ws",
  });
  revocableWorkspaceId = await seedWorkspace(d1, TEST_USER.id, {
    name: "Revocable Workspace",
    slug: "revocable-ws",
  });
  projectId = await seedProject(d1, workspaceId, { name: "Feed Project" });
  taskGroupId = await seedTaskGroup(d1, projectId);
  foreignProjectId = await seedProject(d1, foreignWorkspaceId, {
    name: "Foreign Project",
  });
  foreignTaskGroupId = await seedTaskGroup(d1, foreignProjectId);
});

afterAll(async () => {
  await dispose();
});

beforeEach(() => {
  installCookieAuthMock();
});

afterEach(async () => {
  await d1.prepare("DELETE FROM task").run();
  await d1.prepare("DELETE FROM calendar_feed_token").run();
  await d1.prepare("DELETE FROM api_token").run();
});

describe("GET /calendar/feed/:token — content", () => {
  it("serves the assignee's due tasks as ICS and scopes strictly to the token's workspace", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    const mineId = await seedTask(d1, projectId, taskGroupId, {
      title: "Ship the calendar feed",
      assigneeId: TEST_USER.id,
      dueDate: new Date("2026-03-10"),
    });
    await seedTask(d1, projectId, taskGroupId, {
      title: "Someone elses task",
      assigneeId: TEST_USER_2.id,
      dueDate: new Date("2026-03-10"),
    });
    await seedTask(d1, projectId, taskGroupId, {
      title: "No due date task",
      assigneeId: TEST_USER.id,
    });
    await seedTask(d1, foreignProjectId, foreignTaskGroupId, {
      title: "Cross workspace task",
      assigneeId: TEST_USER.id,
      dueDate: new Date("2026-03-10"),
    });

    const res = await app.request(feedRequest(plaintext));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300");

    const body = unfold(await res.text());
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("X-WR-CALNAME:Cadence — Primary Workspace");
    expect(body).toContain("SUMMARY:Ship the calendar feed");
    expect(body).toContain(`UID:task-${mineId}@cadence`);
    expect(body).toContain("DTSTART;VALUE=DATE:20260310");
    expect(body).toContain("DTEND;VALUE=DATE:20260311");
    const taskUrl = `http://localhost/w/primary-ws/projects/${projectId}/board?task=${mineId}`;
    expect(body).toContain(`URL:${taskUrl}`);
    expect(body).toContain(`DESCRIPTION:Project: Feed Project\\n${taskUrl}`);

    expect(body).not.toContain("Someone elses task");
    expect(body).not.toContain("No due date task");
    expect(body).not.toContain("Cross workspace task");
  });

  it("emits exclusive DTEND for multi-day spans (start → due + 1 day)", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    await seedTask(d1, projectId, taskGroupId, {
      title: "Span task",
      assigneeId: TEST_USER.id,
      startDate: new Date("2026-03-10"),
      dueDate: new Date("2026-03-12"),
    });

    const body = unfold(await (await app.request(feedRequest(plaintext))).text());
    expect(body).toContain("DTSTART;VALUE=DATE:20260310");
    expect(body).toContain("DTEND;VALUE=DATE:20260313");
  });

  it("includes a start-only task (no due date) as a single all-day event on its start day", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    const startOnlyId = await seedTask(d1, projectId, taskGroupId, {
      title: "Kickoff with no deadline",
      assigneeId: TEST_USER.id,
      startDate: new Date("2026-03-10"),
    });

    const body = unfold(await (await app.request(feedRequest(plaintext))).text());
    expect(body).toContain("SUMMARY:Kickoff with no deadline");
    expect(body).toContain(`UID:task-${startOnlyId}@cadence`);
    expect(body).toContain("DTSTART;VALUE=DATE:20260310");
    expect(body).toContain("DTEND;VALUE=DATE:20260311");
  });

  it("includes recently-completed tasks with STATUS:COMPLETED and excludes stale or timestampless completions", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    await seedTask(d1, projectId, taskGroupId, {
      title: "Open task",
      assigneeId: TEST_USER.id,
      dueDate: new Date("2026-04-01"),
    });
    const recentDoneId = await seedTask(d1, projectId, taskGroupId, {
      title: "Recently done task",
      assigneeId: TEST_USER.id,
      completed: true,
      dueDate: new Date("2026-04-02"),
    });
    await setCompletedAt(recentDoneId, new Date(Date.now() - DAY_MS));
    const staleDoneId = await seedTask(d1, projectId, taskGroupId, {
      title: "Stale done task",
      assigneeId: TEST_USER.id,
      completed: true,
      dueDate: new Date("2026-04-03"),
    });
    await setCompletedAt(staleDoneId, new Date(Date.now() - 40 * DAY_MS));
    await seedTask(d1, projectId, taskGroupId, {
      title: "Timestampless done task",
      assigneeId: TEST_USER.id,
      completed: true,
      dueDate: new Date("2026-04-04"),
    });

    const body = unfold(await (await app.request(feedRequest(plaintext))).text());
    expect(body).toContain("SUMMARY:Open task");
    expect(body).toContain("SUMMARY:Recently done task");
    expect(body).not.toContain("Stale done task");
    expect(body).not.toContain("Timestampless done task");
    expect(body.match(/STATUS:COMPLETED/g)).toHaveLength(1);
  });

  it("keeps UIDs stable across fetches so subscribed clients update in place", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Stable UID task",
      assigneeId: TEST_USER.id,
      dueDate: new Date("2026-05-01"),
    });

    const first = unfold(await (await app.request(feedRequest(plaintext))).text());
    const second = unfold(await (await app.request(feedRequest(plaintext))).text());

    const uidsOf = (ics: string) => ics.match(/UID:[^\r\n]+/g) ?? [];
    expect(uidsOf(first)).toEqual([`UID:task-${taskId}@cadence`]);
    expect(uidsOf(second)).toEqual(uidsOf(first));
    expect(second).toBe(first);
  });

  it("strips an optional .ics suffix from the token path segment", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();
    await seedTask(d1, projectId, taskGroupId, {
      title: "Suffix task",
      assigneeId: TEST_USER.id,
      dueDate: new Date("2026-05-02"),
    });

    const res = await app.request(feedRequest(`${plaintext}.ics`));
    expect(res.status).toBe(200);
    const body = unfold(await res.text());
    expect(body).toContain("SUMMARY:Suffix task");
  });

  it("caps the feed at 500 events, keeping the earliest-due tasks", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    const baseUtc = Date.UTC(2026, 0, 1);
    const nowSec = Math.floor(Date.now() / 1000);
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 501; i += 1) {
      stmts.push(
        d1
          .prepare(
            `INSERT INTO task (id, projectId, taskGroupId, title, completed, priority, assigneeId, dueDate, position, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, 0, 'none', ?, ?, ?, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            projectId,
            taskGroupId,
            `Bulk task ${i}`,
            TEST_USER.id,
            Math.floor((baseUtc + i * DAY_MS) / 1000),
            `bulk${String(i).padStart(6, "0")}`,
            nowSec,
            nowSec
          )
      );
    }
    for (let i = 0; i < stmts.length; i += 100) {
      await d1.batch(stmts.slice(i, i + 100));
    }

    const body = unfold(await (await app.request(feedRequest(plaintext))).text());
    expect(body.match(/BEGIN:VEVENT/g)).toHaveLength(500);
    expect(body).toContain("SUMMARY:Bulk task 0");
    expect(body).toContain("SUMMARY:Bulk task 499");
    expect(body).not.toContain("SUMMARY:Bulk task 500");
  }, 20000);
});

describe("GET /calendar/feed/:token — project access", () => {
  const assignee = makeTestUser("feed-assignee", "Fay Assignee");
  const admin = makeTestUser("feed-admin", "Ada Admin");

  beforeAll(async () => {
    await seedUser(d1, assignee);
    await seedUser(d1, admin);
    await seedWorkspaceMember(d1, workspaceId, assignee.id, "member");
    await seedWorkspaceMember(d1, workspaceId, admin.id, "admin");
  });

  async function feedWithOneAssignedTask(userId: string) {
    const { plaintext } = await seedFeedToken({ userId });
    await seedTask(d1, projectId, taskGroupId, {
      title: "Assigned work",
      assigneeId: userId,
      dueDate: new Date("2026-03-10"),
    });
    return async () => {
      const res = await buildApp().request(feedRequest(plaintext));
      expect(res.status).toBe(200);
      return unfold(await res.text());
    };
  }

  it("omits a task assigned to someone never on its project", async () => {
    const fetchFeed = await feedWithOneAssignedTask(assignee.id);
    const feed = await fetchFeed();
    expect(feed).toContain("BEGIN:VCALENDAR");
    expect(feed).not.toContain("BEGIN:VEVENT");
  });

  it("serves a project member's task until they are removed from the project", async () => {
    const membershipId = await seedProjectMember(d1, projectId, assignee.id);
    const fetchFeed = await feedWithOneAssignedTask(assignee.id);
    expect(await fetchFeed()).toContain("SUMMARY:Assigned work");

    await d1.prepare("DELETE FROM project_member WHERE id = ?").bind(membershipId).run();
    expect(await fetchFeed()).not.toContain("BEGIN:VEVENT");
  });

  it("serves a workspace admin's task from a project they are not on", async () => {
    const fetchFeed = await feedWithOneAssignedTask(admin.id);
    expect(await fetchFeed()).toContain("SUMMARY:Assigned work");
  });
});

describe("GET /calendar/feed/:token — verification", () => {
  it("returns identical 404s for garbage, unknown-but-well-formed, and PAT-prefixed tokens", async () => {
    const app = buildApp();
    await seedFeedToken();

    const garbage = await app.request(feedRequest("garbage"));
    const { plaintext: unknownToken } = await mintToken(
      CALENDAR_FEED_TOKEN_PREFIX,
      TEST_TOKEN_HASH_PEPPER
    );
    const unknown = await app.request(feedRequest(unknownToken));
    const pat = await app.request(
      feedRequest(`${TOKEN_PREFIX}AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`)
    );

    expect(garbage.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(pat.status).toBe(404);

    const garbageBody = await garbage.json<{ error: string }>();
    const unknownBody = await unknown.json<{ error: string }>();
    const patBody = await pat.json<{ error: string }>();
    expect(unknownBody.error).toBe(garbageBody.error);
    expect(patBody.error).toBe(garbageBody.error);
  });

  it("kills the feed the moment workspace membership is revoked", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken({
      workspaceId: revocableWorkspaceId,
    });

    const before = await app.request(feedRequest(plaintext));
    expect(before.status).toBe(200);

    await d1
      .prepare("DELETE FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(revocableWorkspaceId, TEST_USER.id)
      .run();

    const after = await app.request(feedRequest(plaintext));
    expect(after.status).toBe(404);
  });

  it("rate-limits per token: 31st fetch inside the window gets 429", async () => {
    const app = buildApp();
    const { plaintext } = await seedFeedToken();

    for (let i = 0; i < 30; i += 1) {
      const res = await app.request(feedRequest(plaintext));
      expect(res.status).toBe(200);
    }
    const blocked = await app.request(feedRequest(plaintext));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });
});

describe("calendar-feed management surface", () => {
  it("GET reports exists:false (with no-store) before any feed is minted", async () => {
    const app = buildApp();
    const res = await app.request(cookieRequest("GET", `/workspaces/${workspaceId}/calendar-feed`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      exists: false,
      createdAt: null,
      lastUsedAt: null,
    });
  });

  it("POST mints an absolute one-time URL and persists only the peppered hash", async () => {
    const app = buildApp();
    const res = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/calendar-feed`)
    );
    expect(res.status).toBe(201);
    const { url } = await res.json<{ url: string }>();
    expect(url).toMatch(
      new RegExp(
        `^http://localhost/api/calendar/feed/${CALENDAR_FEED_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`
      )
    );

    const plaintext = url.slice(url.lastIndexOf("/") + 1);
    const rows = await d1
      .prepare("SELECT tokenHash FROM calendar_feed_token WHERE userId = ? AND workspaceId = ?")
      .bind(TEST_USER.id, workspaceId)
      .all<{ tokenHash: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].tokenHash).not.toContain(plaintext);
    expect(rows.results[0].tokenHash).toBe(await hashToken(plaintext, TEST_TOKEN_HASH_PEPPER));

    const feedPath = new URL(url).pathname.replace(/^\/api/, "");
    const feedRes = await app.request(
      new Request(`http://localhost${feedPath}`, { method: "GET" })
    );
    expect(feedRes.status).toBe(200);
  });

  it("regenerating replaces the row and instantly kills the old URL", async () => {
    const app = buildApp();
    const first = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/calendar-feed`)
    );
    const { url: urlA } = await first.json<{ url: string }>();
    const second = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/calendar-feed`)
    );
    expect(second.status).toBe(201);
    const { url: urlB } = await second.json<{ url: string }>();
    expect(urlB).not.toBe(urlA);

    const count = await d1
      .prepare("SELECT COUNT(*) AS n FROM calendar_feed_token WHERE userId = ? AND workspaceId = ?")
      .bind(TEST_USER.id, workspaceId)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);

    const tokenA = urlA.slice(urlA.lastIndexOf("/") + 1);
    const tokenB = urlB.slice(urlB.lastIndexOf("/") + 1);
    expect((await app.request(feedRequest(tokenA))).status).toBe(404);
    expect((await app.request(feedRequest(tokenB))).status).toBe(200);
  });

  it("DELETE revokes the feed, is idempotent, and the old URL 404s", async () => {
    const app = buildApp();
    const minted = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/calendar-feed`)
    );
    const { url } = await minted.json<{ url: string }>();
    const token = url.slice(url.lastIndexOf("/") + 1);

    const del = await app.request(
      cookieRequest("DELETE", `/workspaces/${workspaceId}/calendar-feed`)
    );
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ ok: true });

    expect((await app.request(feedRequest(token))).status).toBe(404);

    const status = await app.request(
      cookieRequest("GET", `/workspaces/${workspaceId}/calendar-feed`)
    );
    expect(await status.json()).toEqual({
      exists: false,
      createdAt: null,
      lastUsedAt: null,
    });

    const delAgain = await app.request(
      cookieRequest("DELETE", `/workspaces/${workspaceId}/calendar-feed`)
    );
    expect(delAgain.status).toBe(200);
    expect(await delAgain.json()).toEqual({ ok: true });
  });

  it("GET reflects createdAt immediately and lastUsedAt after a feed fetch", async () => {
    const app = buildApp();
    const minted = await app.request(
      cookieRequest("POST", `/workspaces/${workspaceId}/calendar-feed`)
    );
    const { url } = await minted.json<{ url: string }>();
    const token = url.slice(url.lastIndexOf("/") + 1);

    const before = await app.request(
      cookieRequest("GET", `/workspaces/${workspaceId}/calendar-feed`)
    );
    const beforeBody = await before.json<{
      exists: boolean;
      createdAt: string | null;
      lastUsedAt: string | null;
    }>();
    expect(beforeBody.exists).toBe(true);
    expect(beforeBody.createdAt).toEqual(expect.any(String));
    expect(beforeBody.lastUsedAt).toBeNull();

    expect((await app.request(feedRequest(token))).status).toBe(200);
    await vi.waitFor(async () => {
      const row = await d1
        .prepare("SELECT lastUsedAt FROM calendar_feed_token WHERE userId = ? AND workspaceId = ?")
        .bind(TEST_USER.id, workspaceId)
        .first<{ lastUsedAt: number | null }>();
      expect(row?.lastUsedAt).not.toBeNull();
    });

    const after = await app.request(
      cookieRequest("GET", `/workspaces/${workspaceId}/calendar-feed`)
    );
    const afterBody = await after.json<{ lastUsedAt: string | null }>();
    expect(afterBody.lastUsedAt).toEqual(expect.any(String));
  });
});
