/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiToken } from "../../db/schema";
import type { AppEnv } from "../env";
import dashboardRoutes from "../routes/dashboard/dashboard.routes";
import notificationRoutes from "../routes/notifications/notifications.routes";
import searchRoutes from "../routes/search/search.routes";
import uploadRoutes from "../routes/uploads/uploads.routes";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  seedNotification,
  seedProject,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";

let d1: D1Database;
let dispose: () => Promise<void>;

let wsId: string;
let projectId: string;
let notifId: string;

const DUE_SOON = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());

  await seedUser(d1, TEST_USER);
  wsId = await seedWorkspace(d1, TEST_USER.id, { name: "Scope WS", slug: "scope-ws" });
  projectId = await seedProject(d1, wsId, { name: "Scope Project", budget: 1000 });

  const groupId = await seedTaskGroup(d1, projectId, { name: "To Do" });
  const taskId = await seedTask(d1, projectId, groupId, {
    title: "Scope task",
    assigneeId: TEST_USER.id,
    dueDate: DUE_SOON,
  });

  await seedTaskActivity(d1, taskId, TEST_USER.id, {
    field: "title",
    newValue: "renamed",
  });

  notifId = await seedNotification(d1, TEST_USER.id, {
    title: "Scope notification",
    workspaceId: wsId,
  });
});

afterAll(async () => {
  await dispose();
});

function pat(scopes: string[]): ApiToken {
  return fakePat({
    id: "tok_capability_scope_test",
    workspaceId: wsId,
    name: "capability-scope-test",
    scopes: JSON.stringify(scopes),
  });
}

function appWith(token: ApiToken | null) {
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    fakeAuth(d1, TEST_USER, {
      apiToken: token,
      requestId: "pat-capability-scope-test",
      env: { STORAGE: { get: () => Promise.resolve(null) } },
    })
  );
  app.route("/", searchRoutes);
  app.route("/", dashboardRoutes);
  app.route("/", notificationRoutes);
  app.route("/", uploadRoutes);
  return app;
}

type Req = { path: string; method?: string };

async function callAs(token: ApiToken | null, req: Req): Promise<Response> {
  return appWith(token).request(req.path, { method: req.method ?? "GET" });
}

async function expectDenied(scopes: string[], req: Req, missing: string) {
  const res = await callAs(pat(scopes), req);
  expect(res.status).toBe(403);
  const body = await res.json<{ error: string }>();
  expect(body.error).toBe(`Insufficient scope: requires ${missing}`);
}

async function expectAllowed(scopes: string[], req: Req) {
  const res = await callAs(pat(scopes), req);
  expect(res.status).toBe(200);
}

async function expectCookieUnaffected(req: Req) {
  const res = await callAs(null, req);
  expect(res.status).toBe(200);
}

const UNRELATED = ["team:read"];

describe("dashboard routes require task/project read scopes", () => {
  it("GET /workspaces/:id/dashboard refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/workspaces/${wsId}/dashboard` }, "task:read");
  });

  it("GET /workspaces/:id/dashboard also refuses a task-only token (it returns project rows)", async () => {
    await expectDenied(["task:read"], { path: `/workspaces/${wsId}/dashboard` }, "project:read");
  });

  it("GET /workspaces/:id/dashboard passes with both scopes, and for a cookie session", async () => {
    await expectAllowed(["task:read", "project:read"], { path: `/workspaces/${wsId}/dashboard` });
    await expectCookieUnaffected({ path: `/workspaces/${wsId}/dashboard` });
  });

  it("GET /workspaces/:id/dashboard/my-tasks refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/workspaces/${wsId}/dashboard/my-tasks` }, "task:read");
  });

  it("GET /workspaces/:id/dashboard/my-tasks passes on task:read alone", async () => {
    await expectAllowed(["task:read"], { path: `/workspaces/${wsId}/dashboard/my-tasks` });
    await expectCookieUnaffected({ path: `/workspaces/${wsId}/dashboard/my-tasks` });
  });

  it("GET /workspaces/:id/dashboard/upcoming refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/workspaces/${wsId}/dashboard/upcoming` }, "task:read");
  });

  it("GET /workspaces/:id/dashboard/upcoming passes on task:read alone", async () => {
    await expectAllowed(["task:read"], { path: `/workspaces/${wsId}/dashboard/upcoming` });
    await expectCookieUnaffected({ path: `/workspaces/${wsId}/dashboard/upcoming` });
  });

  it("GET /workspaces/:id/activity refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/workspaces/${wsId}/activity` }, "task:read");
  });

  it("GET /workspaces/:id/activity passes on task:read alone", async () => {
    await expectAllowed(["task:read"], { path: `/workspaces/${wsId}/activity` });
    await expectCookieUnaffected({ path: `/workspaces/${wsId}/activity` });
  });

  it("GET /projects/:id/dashboard refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/projects/${projectId}/dashboard` }, "task:read");
  });

  it("GET /projects/:id/dashboard also refuses a task-only token (it returns the budget)", async () => {
    await expectDenied(["task:read"], { path: `/projects/${projectId}/dashboard` }, "project:read");
  });

  it("GET /projects/:id/dashboard passes with both scopes, and for a cookie session", async () => {
    await expectAllowed(["task:read", "project:read"], {
      path: `/projects/${projectId}/dashboard`,
    });
    await expectCookieUnaffected({ path: `/projects/${projectId}/dashboard` });
  });

  it("GET /projects/:id/activity refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: `/projects/${projectId}/activity` }, "task:read");
  });

  it("GET /projects/:id/activity passes on task:read alone", async () => {
    await expectAllowed(["task:read"], { path: `/projects/${projectId}/activity` });
    await expectCookieUnaffected({ path: `/projects/${projectId}/activity` });
  });

  it("honors the read:* aggregate across every dashboard route", async () => {
    for (const path of [
      `/workspaces/${wsId}/dashboard`,
      `/workspaces/${wsId}/dashboard/my-tasks`,
      `/workspaces/${wsId}/dashboard/upcoming`,
      `/workspaces/${wsId}/activity`,
      `/projects/${projectId}/dashboard`,
      `/projects/${projectId}/activity`,
    ]) {
      await expectAllowed(["read:*"], { path });
    }
  });
});

describe("search route requires task:read and project:read", () => {
  const searchPath = () => `/workspaces/${wsId}/search?q=Scope`;

  it("refuses a token holding neither scope", async () => {
    await expectDenied(UNRELATED, { path: searchPath() }, "task:read");
  });

  it("refuses a task-only token (the response includes project rows)", async () => {
    await expectDenied(["task:read"], { path: searchPath() }, "project:read");
  });

  it("refuses a project-only token (the response includes task rows)", async () => {
    await expectDenied(["project:read"], { path: searchPath() }, "task:read");
  });

  it("passes with both scopes, with read:*, and for a cookie session", async () => {
    await expectAllowed(["task:read", "project:read"], { path: searchPath() });
    await expectAllowed(["read:*"], { path: searchPath() });
    await expectCookieUnaffected({ path: searchPath() });
  });
});

describe("notification routes require task scopes", () => {
  it("GET /notifications refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: "/notifications" }, "task:read");
  });

  it("GET /notifications passes on task:read, and for a cookie session", async () => {
    await expectAllowed(["task:read"], { path: "/notifications" });
    await expectCookieUnaffected({ path: "/notifications" });
  });

  it("GET /notifications/unread-count refuses a token without task:read", async () => {
    await expectDenied(UNRELATED, { path: "/notifications/unread-count" }, "task:read");
  });

  it("GET /notifications/unread-count passes on task:read, and for a cookie session", async () => {
    await expectAllowed(["task:read"], { path: "/notifications/unread-count" });
    await expectCookieUnaffected({ path: "/notifications/unread-count" });
  });

  it("PATCH /notifications/:id/read refuses a read-only token", async () => {
    await expectDenied(
      ["task:read"],
      { path: `/notifications/${notifId}/read`, method: "PATCH" },
      "task:write"
    );
  });

  it("PATCH /notifications/:id/read passes with task:write, and for a cookie session", async () => {
    await expectAllowed(["task:write"], {
      path: `/notifications/${notifId}/read`,
      method: "PATCH",
    });
    await expectCookieUnaffected({ path: `/notifications/${notifId}/read`, method: "PATCH" });
  });

  it("POST /notifications/mark-all-read refuses a read-only token", async () => {
    await expectDenied(
      ["task:read"],
      { path: "/notifications/mark-all-read", method: "POST" },
      "task:write"
    );
  });

  it("POST /notifications/mark-all-read passes with task:write, and for a cookie session", async () => {
    await expectAllowed(["task:write"], {
      path: "/notifications/mark-all-read",
      method: "POST",
    });
    await expectCookieUnaffected({ path: "/notifications/mark-all-read", method: "POST" });
  });

  it("DELETE /notifications/:id refuses a read-only token", async () => {
    await expectDenied(
      ["task:read"],
      { path: `/notifications/${notifId}`, method: "DELETE" },
      "task:write"
    );
  });

  it("DELETE /notifications/:id passes with task:write and does NOT demand task:delete", async () => {
    const res = await callAs(pat(["task:write"]), {
      path: `/notifications/${notifId}`,
      method: "DELETE",
    });
    expect(res.status).toBe(200);
  });
});

describe("upload routes require attachment scopes", () => {
  const FILE = "/uploads/task-attachment/some-user/some-file.txt";

  it("GET /uploads/... refuses a token with no attachment scope", async () => {
    await expectDenied(UNRELATED, { path: FILE }, "attachment:read");
  });

  it("GET /uploads/... lets a token holding attachment:read reach the handler", async () => {
    const res = await callAs(pat(["attachment:read"]), { path: FILE });
    expect(res.status).not.toBe(403);
    expect(await res.text()).not.toContain("Insufficient scope");
  });

  it("DELETE /uploads/:id refuses a read-only token, and takes attachment:write", async () => {
    await expectDenied(
      ["attachment:read"],
      { path: "/uploads/x", method: "DELETE" },
      "attachment:write"
    );
    const res = await callAs(pat(["attachment:write"]), {
      path: "/uploads/x",
      method: "DELETE",
    });
    expect(res.status).not.toBe(403);
  });

  it("leaves a cookie session completely unaffected", async () => {
    const res = await callAs(null, { path: FILE });
    expect(res.status).not.toBe(403);
    expect(await res.text()).not.toContain("Insufficient scope");
  });
});
