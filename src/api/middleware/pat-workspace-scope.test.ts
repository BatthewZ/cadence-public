/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { ApiToken } from "../../db/schema";
import type { AppEnv } from "../env";
import type { EmailMessage, EmailSendResult } from "../lib/email/types";

const mockEmailSend = vi.fn<(msg: EmailMessage) => Promise<EmailSendResult>>(() =>
  Promise.resolve({ id: "test-email-id" })
);
vi.mock("../lib/email", () => ({
  createEmailService: vi.fn(() => ({ send: mockEmailSend })),
}));

import dashboardRoutes from "../routes/dashboard/dashboard.routes";
import notificationRoutes from "../routes/notifications/notifications.routes";
import projectRoutes from "../routes/projects/projects.routes";
import taskGroupRoutes from "../routes/task-groups/task-groups.routes";
import webhookRoutes from "../routes/webhooks/webhooks.routes";
import { exportWorkspace } from "../routes/workspaces/export.handlers";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  jsonRequest,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";
import { requireWorkspaceRole } from "./authorize";
import { requireAuth } from "./require-auth";

let d1: D1Database;
let dispose: () => Promise<void>;

let wsA: string;
let projSelected: string;
let projSibling: string;

let groupSelected: string;
let groupSibling: string;
let taskSelected: string;
let taskSibling: string;

let whSelected: string;
let whSibling: string;
let whWorkspace: string;

let wsB: string;
let projInWsB: string;

let notifSelected: string;
let notifSibling: string;
let notifOtherWorkspace: string;
let notifWorkspaceLevel: string;
let notifForeignWorkspaceLevel: string;
let notifUntethered: string;

const DUE_SOON = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());

  await seedUser(d1, TEST_USER);
  wsA = await seedWorkspace(d1, TEST_USER.id, { name: "Workspace A" });

  projSelected = await seedProject(d1, wsA, { name: "Alpha Selected Project" });
  projSibling = await seedProject(d1, wsA, { name: "Alpha Sibling Project" });

  groupSelected = await seedTaskGroup(d1, projSelected, { name: "Column Selected" });
  groupSibling = await seedTaskGroup(d1, projSibling, { name: "Column Sibling" });

  taskSelected = await seedTask(d1, projSelected, groupSelected, {
    title: "Alpha task in selected",
    assigneeId: TEST_USER.id,
    dueDate: DUE_SOON,
  });
  taskSibling = await seedTask(d1, projSibling, groupSibling, {
    title: "Alpha task in sibling",
    assigneeId: TEST_USER.id,
    dueDate: DUE_SOON,
  });

  whSelected = (await seedWebhook(d1, wsA, { name: "wh-selected", projectId: projSelected })).id;
  whSibling = (await seedWebhook(d1, wsA, { name: "wh-sibling", projectId: projSibling })).id;
  whWorkspace = (await seedWebhook(d1, wsA, { name: "wh-workspace" })).id;

  await seedUser(d1, TEST_USER_2);
  wsB = await seedWorkspace(d1, TEST_USER_2.id, { slug: "ws-b", name: "Workspace B" });
  await seedWorkspaceMember(d1, wsB, TEST_USER.id, "member");
  projInWsB = await seedProject(d1, wsB, { name: "Project In B" });

  notifSelected = await seedNotificationRow({
    title: 'You were assigned to "selected task"',
    projectId: projSelected,
    taskId: taskSelected,
  });
  notifSibling = await seedNotificationRow({
    title: 'You were assigned to "SIBLING SECRET TASK"',
    body: "sibling comment body leak",
    projectId: projSibling,
    taskId: taskSibling,
  });
  notifOtherWorkspace = await seedNotificationRow({
    title: "Notification from workspace B",
    projectId: projInWsB,
  });
  notifWorkspaceLevel = await seedNotificationRow({
    title: "You were invited to Workspace A",
    workspaceId: wsA,
  });
  notifForeignWorkspaceLevel = await seedNotificationRow({
    title: "You were invited to Workspace B",
    workspaceId: wsB,
  });
  notifUntethered = await seedNotificationRow({ title: "Account-level notice" });
});

async function seedNotificationRow(opts: {
  title: string;
  body?: string;
  workspaceId?: string;
  projectId?: string;
  taskId?: string;
}): Promise<string> {
  const id = crypto.randomUUID();
  await d1
    .prepare(
      `INSERT INTO notification (id, userId, type, title, body, read, workspaceId, projectId, taskId, createdAt)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    )
    .bind(
      id,
      TEST_USER.id,
      "task_assigned",
      opts.title,
      opts.body ?? null,
      opts.workspaceId ?? null,
      opts.projectId ?? null,
      opts.taskId ?? null,
      Math.floor(Date.now() / 1000)
    )
    .run();
  return id;
}

afterAll(async () => {
  await dispose();
});

function pat(overrides: Partial<ApiToken>): ApiToken {
  return fakePat({
    id: "tok_ws_scope_test",
    workspaceId: wsA,
    name: "ws-scope-test",
    ...overrides,
  });
}

const narrowToken = () =>
  pat({
    id: "tok_narrow",
    projectScope: "selected",
    projectIds: JSON.stringify([projSelected]),
  });

const emptyToken = () => pat({ id: "tok_empty", projectScope: "selected", projectIds: "[]" });

const allToken = () => pat({ id: "tok_all", projectScope: "all" });

function appWith(token: ApiToken | null) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER, { apiToken: token, requestId: "pat-ws-scope-test" }));
  app.route("/", dashboardRoutes);
  app.route("/", taskGroupRoutes);
  app.route("/", projectRoutes);
  app.route("/", webhookRoutes);
  app.route("/", notificationRoutes);
  app.get(
    "/workspaces/:workspaceId/export",
    requireAuth,
    requireWorkspaceRole("owner", "admin"),
    exportWorkspace
  );
  return app;
}

async function getAsAll<T>(path: string): Promise<{
  narrow: T;
  all: T;
  cookie: T;
  narrowStatus: number;
  allStatus: number;
  cookieStatus: number;
}> {
  const [narrowRes, allRes, cookieRes] = await Promise.all([
    appWith(narrowToken()).request(path),
    appWith(allToken()).request(path),
    appWith(null).request(path),
  ]);
  return {
    narrow: await narrowRes.json<T>(),
    all: await allRes.json<T>(),
    cookie: await cookieRes.json<T>(),
    narrowStatus: narrowRes.status,
    allStatus: allRes.status,
    cookieStatus: cookieRes.status,
  };
}

const sorted = (xs: string[]) => [...xs].sort();

describe("GET /workspaces/:id/dashboard", () => {
  it("aggregates only over the narrow token's project", async () => {
    const r = await getAsAll<{
      projects: { id: string }[];
      taskCounts: { totalCount: number };
    }>(`/workspaces/${wsA}/dashboard`);

    expect(r.narrowStatus).toBe(200);
    expect(r.narrow.projects.map((p) => p.id)).toEqual([projSelected]);
    expect(r.narrow.taskCounts.totalCount).toBe(1);
  });

  it("leaves an all-scope token and a cookie session aggregating over both", async () => {
    const r = await getAsAll<{
      projects: { id: string }[];
      taskCounts: { totalCount: number };
    }>(`/workspaces/${wsA}/dashboard`);

    expect(r.allStatus).toBe(200);
    expect(sorted(r.all.projects.map((p) => p.id))).toEqual(sorted([projSelected, projSibling]));
    expect(r.all.taskCounts.totalCount).toBe(2);

    expect(r.cookieStatus).toBe(200);
    expect(sorted(r.cookie.projects.map((p) => p.id))).toEqual(sorted([projSelected, projSibling]));
    expect(r.cookie.taskCounts.totalCount).toBe(2);
  });
});

describe("GET /workspaces/:id/dashboard/my-tasks", () => {
  it("returns only the narrow token's tasks", async () => {
    const r = await getAsAll<{ tasks: { id: string }[] }>(`/workspaces/${wsA}/dashboard/my-tasks`);

    expect(r.narrowStatus).toBe(200);
    expect(r.narrow.tasks.map((t) => t.id)).toEqual([taskSelected]);

    expect(sorted(r.all.tasks.map((t) => t.id))).toEqual(sorted([taskSelected, taskSibling]));
    expect(sorted(r.cookie.tasks.map((t) => t.id))).toEqual(sorted([taskSelected, taskSibling]));
  });

  it("intersects with — never overrides — the caller's own projectIds filter", async () => {
    const res = await appWith(narrowToken()).request(
      `/workspaces/${wsA}/dashboard/my-tasks?projectIds=${projSibling}`
    );
    expect(res.status).toBe(200);
    expect((await res.json<{ tasks: unknown[] }>()).tasks).toEqual([]);

    const human = await appWith(null).request(
      `/workspaces/${wsA}/dashboard/my-tasks?projectIds=${projSibling}`
    );
    const humanTasks = await human.json<{ tasks: { id: string }[] }>();
    expect(humanTasks.tasks.map((t) => t.id)).toEqual([taskSibling]);
  });
});

describe("GET /workspaces/:id/task-groups", () => {
  it("drops requested project ids the narrow token may not see", async () => {
    const path = `/workspaces/${wsA}/task-groups?projectIds=${projSelected},${projSibling}`;
    const r = await getAsAll<{ taskGroups: { id: string; projectId: string }[] }>(path);

    expect(r.narrowStatus).toBe(200);
    expect(r.narrow.taskGroups.map((g) => g.id)).toEqual([groupSelected]);
    expect(sorted(r.all.taskGroups.map((g) => g.id))).toEqual(
      sorted([groupSelected, groupSibling])
    );
    expect(sorted(r.cookie.taskGroups.map((g) => g.id))).toEqual(
      sorted([groupSelected, groupSibling])
    );
  });
});

describe("GET /workspaces/:id/projects", () => {
  it("lists only the narrow token's project", async () => {
    const r = await getAsAll<{ projects: { id: string; name: string }[] }>(
      `/workspaces/${wsA}/projects`
    );

    expect(r.narrowStatus).toBe(200);
    expect(r.narrow.projects.map((p) => p.id)).toEqual([projSelected]);
    expect(JSON.stringify(r.narrow)).not.toContain("Alpha Sibling Project");

    expect(sorted(r.all.projects.map((p) => p.id))).toEqual(sorted([projSelected, projSibling]));
    expect(sorted(r.cookie.projects.map((p) => p.id))).toEqual(sorted([projSelected, projSibling]));
  });
});

async function readWebhook(id: string) {
  return await d1
    .prepare("SELECT id, name, projectId, url, active FROM webhook WHERE id = ?")
    .bind(id)
    .first<{ id: string; name: string; projectId: string | null; url: string; active: number }>();
}

async function webhookIds(): Promise<string[]> {
  const { results } = await d1
    .prepare("SELECT id FROM webhook WHERE workspaceId = ?")
    .bind(wsA)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

const SEEDED_WEBHOOKS = () => sorted([whSelected, whSibling, whWorkspace]);

describe("GET /workspaces/:id/webhooks", () => {
  it("lists only webhooks targeting the narrow token's project", async () => {
    const r = await getAsAll<{ webhooks: { id: string }[] }>(`/workspaces/${wsA}/webhooks`);

    expect(r.narrowStatus).toBe(200);
    expect(r.narrow.webhooks.map((w) => w.id)).toEqual([whSelected]);
    expect(sorted(r.all.webhooks.map((w) => w.id))).toEqual(SEEDED_WEBHOOKS());
    expect(sorted(r.cookie.webhooks.map((w) => w.id))).toEqual(SEEDED_WEBHOOKS());
  });
});

describe("GET /workspaces/:id/webhooks/:webhookId", () => {
  it("refuses the narrow token on a sibling-project and a workspace-wide webhook", async () => {
    for (const id of [whSibling, whWorkspace]) {
      const res = await appWith(narrowToken()).request(`/workspaces/${wsA}/webhooks/${id}`);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: "Forbidden" });
    }
  });

  it("serves the narrow token its own project's webhook, and everyone else all three", async () => {
    const own = await appWith(narrowToken()).request(`/workspaces/${wsA}/webhooks/${whSelected}`);
    expect(own.status).toBe(200);
    expect(await own.json<{ webhook: { id: string } }>()).toMatchObject({
      webhook: { id: whSelected },
    });

    for (const token of [allToken(), null]) {
      for (const id of [whSelected, whSibling, whWorkspace]) {
        const res = await appWith(token).request(`/workspaces/${wsA}/webhooks/${id}`);
        expect(res.status).toBe(200);
      }
    }
  });
});

describe("POST /workspaces/:id/webhooks", () => {
  afterEach(async () => {
    await d1
      .prepare("DELETE FROM webhook WHERE workspaceId = ? AND id NOT IN (?, ?, ?)")
      .bind(wsA, whSelected, whSibling, whWorkspace)
      .run();
  });

  const body = (projectId?: string) => ({
    name: "created-by-test",
    url: "https://example.com/created",
    events: ["task.created"],
    ...(projectId ? { projectId } : {}),
  });

  it("refuses to persist a webhook targeting a project outside the token's list", async () => {
    const before = await webhookIds();
    const res = await appWith(narrowToken()).request(
      jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(projSibling))
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "Forbidden" });
    expect(sorted(await webhookIds())).toEqual(sorted(before));
  });

  it("refuses to persist a workspace-wide webhook for a narrowed token", async () => {
    const before = await webhookIds();
    const res = await appWith(narrowToken()).request(
      jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body())
    );

    expect(res.status).toBe(403);
    expect(sorted(await webhookIds())).toEqual(sorted(before));
  });

  it("answers an unknown project id identically to an off-list one (no existence oracle)", async () => {
    const unknownId = crypto.randomUUID();
    const [offList, unknown] = await Promise.all([
      appWith(narrowToken()).request(
        jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(projSibling))
      ),
      appWith(narrowToken()).request(
        jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(unknownId))
      ),
    ]);

    expect(offList.status).toBe(unknown.status);
    expect(offList.status).toBe(403);
    expect(await offList.json<{ error: string }>()).toEqual(
      await unknown.json<{ error: string }>()
    );
  });

  it("still gives a cookie session the more useful 400 for an unknown project id", async () => {
    const res = await appWith(null).request(
      jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(crypto.randomUUID()))
    );
    expect(res.status).toBe(400);
    expect(await res.json<{ error: string }>()).toMatchObject({
      error: "Project not found in this workspace",
    });
  });

  it("still persists a webhook for a project ON the token's list", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(projSelected))
    );
    expect(res.status).toBe(201);

    const created = await res.json<{ webhook: { id: string } }>();
    const row = await readWebhook(created.webhook.id);
    expect(row?.projectId).toBe(projSelected);
  });

  it("leaves an all-scope token and a cookie session able to target any project", async () => {
    for (const token of [allToken(), null]) {
      for (const projectId of [projSibling, undefined]) {
        const res = await appWith(token).request(
          jsonRequest("POST", `/workspaces/${wsA}/webhooks`, body(projectId))
        );
        expect(res.status).toBe(201);
        const created = await res.json<{ webhook: { id: string } }>();
        const row = await readWebhook(created.webhook.id);
        expect(row?.projectId).toBe(projectId ?? null);
      }
    }
  });
});

describe("PATCH /workspaces/:id/webhooks/:webhookId", () => {
  afterEach(async () => {
    await d1
      .prepare("UPDATE webhook SET name = ?, projectId = ? WHERE id = ?")
      .bind("wh-selected", projSelected, whSelected)
      .run();
    await d1
      .prepare("UPDATE webhook SET name = ?, projectId = ?, url = ? WHERE id = ?")
      .bind("wh-sibling", projSibling, "https://example.com/webhook", whSibling)
      .run();
  });

  it("refuses to let a narrow token edit a sibling project's webhook", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSibling}`, {
        name: "hijacked",
      })
    );
    expect(res.status).toBe(403);
    expect((await readWebhook(whSibling))?.name).toBe("wh-sibling");
  });

  it("refuses to let a narrow token REPOINT its own webhook at a denied project", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSelected}`, {
        projectId: projSibling,
      })
    );
    expect(res.status).toBe(403);
    expect((await readWebhook(whSelected))?.projectId).toBe(projSelected);
  });

  it("refuses to let a narrow token widen its own webhook to workspace-wide", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSelected}`, {
        projectId: null,
      })
    );
    expect(res.status).toBe(403);
    expect((await readWebhook(whSelected))?.projectId).toBe(projSelected);
  });

  it("refuses to let a narrow token STEAL a sibling webhook by repointing it in-scope", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSibling}`, {
        projectId: projSelected,
        name: "stolen",
        url: "https://attacker.example.com/hook",
        regenerateSecret: true,
      })
    );
    expect(res.status).toBe(403);

    const row = await readWebhook(whSibling);
    expect(row?.projectId).toBe(projSibling);
    expect(row?.name).toBe("wh-sibling");
    expect(row?.url).toBe("https://example.com/webhook");
  });

  it("still lets a narrow token edit its OWN project's webhook", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSelected}`, {
        name: "renamed-in-scope",
      })
    );
    expect(res.status).toBe(200);
    expect((await readWebhook(whSelected))?.name).toBe("renamed-in-scope");
  });

  it("leaves an all-scope token and a cookie session able to edit any webhook", async () => {
    const viaToken = await appWith(allToken()).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSibling}`, {
        name: "renamed-by-all-token",
      })
    );
    expect(viaToken.status).toBe(200);
    expect((await readWebhook(whSibling))?.name).toBe("renamed-by-all-token");

    const viaCookie = await appWith(null).request(
      jsonRequest("PATCH", `/workspaces/${wsA}/webhooks/${whSibling}`, {
        name: "renamed-by-cookie",
      })
    );
    expect(viaCookie.status).toBe(200);
    expect((await readWebhook(whSibling))?.name).toBe("renamed-by-cookie");
  });
});

describe("DELETE /workspaces/:id/webhooks/:webhookId", () => {
  it("refuses a narrow token on a sibling-project webhook and leaves the row intact", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("DELETE", `/workspaces/${wsA}/webhooks/${whSibling}`)
    );
    expect(res.status).toBe(403);
    expect(await readWebhook(whSibling)).not.toBeNull();
  });

  it("lets a cookie session delete a throwaway webhook in the sibling project", async () => {
    const throwaway = (await seedWebhook(d1, wsA, { name: "wh-throwaway", projectId: projSibling }))
      .id;
    const res = await appWith(null).request(
      jsonRequest("DELETE", `/workspaces/${wsA}/webhooks/${throwaway}`)
    );
    expect(res.status).toBe(204);
    expect(await readWebhook(throwaway)).toBeNull();
  });
});

describe("POST /workspaces/:id/webhooks/:webhookId/test", () => {
  it("refuses a narrow token on a sibling webhook and fires no delivery", async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response("ok", { status: 200 })));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const res = await appWith(narrowToken()).request(
        jsonRequest("POST", `/workspaces/${wsA}/webhooks/${whSibling}/test`)
      );
      expect(res.status).toBe(403);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("still lets a cookie session test the sibling webhook", async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response("ok", { status: 200 })));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const res = await appWith(null).request(
        jsonRequest("POST", `/workspaces/${wsA}/webhooks/${whSibling}/test`)
      );
      expect(res.status).toBe(200);
      expect(fetchSpy).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("GET /workspaces/:id/export", () => {
  it("still serves the COMPLETE archive to an all-scope token and a cookie session", async () => {
    for (const token of [allToken(), null]) {
      const res = await appWith(token).request(`/workspaces/${wsA}/export`);
      expect(res.status).toBe(200);
      const doc = await res.json<{ projects: { name: string }[] }>();
      expect(sorted(doc.projects.map((p) => p.name))).toEqual(
        sorted(["Alpha Selected Project", "Alpha Sibling Project"])
      );
    }
  });
});

describe("GET /notifications", () => {
  it("shows a narrowed token only its own project's rows, plus non-project rows in its workspace", async () => {
    const res = await appWith(narrowToken()).request("/notifications");
    expect(res.status).toBe(200);
    const body = await res.json<{ notifications: { id: string }[] }>();

    expect(sorted(body.notifications.map((n) => n.id))).toEqual(
      sorted([notifSelected, notifWorkspaceLevel, notifUntethered])
    );
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("SIBLING SECRET TASK");
    expect(raw).not.toContain("sibling comment body leak");
    expect(raw).not.toContain("Notification from workspace B");
    expect(raw).not.toContain("You were invited to Workspace B");
  });

  it("keeps an all-scope token out of OTHER workspaces", async () => {
    const res = await appWith(allToken()).request("/notifications");
    expect(res.status).toBe(200);
    const body = await res.json<{ notifications: { id: string }[] }>();

    expect(sorted(body.notifications.map((n) => n.id))).toEqual(
      sorted([notifSelected, notifSibling, notifWorkspaceLevel, notifUntethered])
    );
    expect(body.notifications.map((n) => n.id)).not.toContain(notifOtherWorkspace);
    expect(body.notifications.map((n) => n.id)).not.toContain(notifForeignWorkspaceLevel);
  });

  it("leaves a cookie session seeing the entire inbox across every workspace", async () => {
    const res = await appWith(null).request("/notifications");
    expect(res.status).toBe(200);
    const body = await res.json<{ notifications: { id: string }[] }>();

    expect(sorted(body.notifications.map((n) => n.id))).toEqual(
      sorted([
        notifSelected,
        notifSibling,
        notifOtherWorkspace,
        notifWorkspaceLevel,
        notifForeignWorkspaceLevel,
        notifUntethered,
      ])
    );
  });

  it("shows a token narrowed to an empty list only its non-project rows", async () => {
    const res = await appWith(emptyToken()).request("/notifications");
    const body = await res.json<{ notifications: { id: string }[] }>();
    expect(sorted(body.notifications.map((n) => n.id))).toEqual(
      sorted([notifWorkspaceLevel, notifUntethered])
    );
  });
});

describe("GET /notifications/unread-count", () => {
  it("counts only what each caller can actually read", async () => {
    const counts: Record<string, number> = {};
    for (const [label, token] of [
      ["narrow", narrowToken()],
      ["all", allToken()],
      ["cookie", null],
    ] as const) {
      const res = await appWith(token).request("/notifications/unread-count");
      expect(res.status).toBe(200);
      counts[label] = (await res.json<{ count: number }>()).count;
    }
    expect(counts).toEqual({ narrow: 3, all: 4, cookie: 6 });
  });
});

describe("notification mutations", () => {
  afterEach(async () => {
    await d1.prepare("UPDATE notification SET read = 0, readAt = NULL").run();
  });

  async function isRead(id: string): Promise<boolean> {
    const row = await d1
      .prepare("SELECT read FROM notification WHERE id = ?")
      .bind(id)
      .first<{ read: number }>();
    return row?.read === 1;
  }

  it("404s a narrowed token marking a sibling project's notification read, and does not write", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/notifications/${notifSibling}/read`)
    );
    expect(res.status).toBe(404);
    expect(await isRead(notifSibling)).toBe(false);
  });

  it("still lets a narrowed token mark its OWN project's notification read", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("PATCH", `/notifications/${notifSelected}/read`)
    );
    expect(res.status).toBe(200);
    expect(await isRead(notifSelected)).toBe(true);
  });

  it("404s a narrowed token deleting a sibling notification, and the row survives", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("DELETE", `/notifications/${notifSibling}`)
    );
    expect(res.status).toBe(404);
    const row = await d1
      .prepare("SELECT id FROM notification WHERE id = ?")
      .bind(notifSibling)
      .first<{ id: string }>();
    expect(row?.id).toBe(notifSibling);
  });

  it("limits mark-all-read to the rows the token can see", async () => {
    const res = await appWith(narrowToken()).request(
      jsonRequest("POST", "/notifications/mark-all-read")
    );
    expect(res.status).toBe(200);

    expect(await isRead(notifSelected)).toBe(true);
    expect(await isRead(notifWorkspaceLevel)).toBe(true);
    expect(await isRead(notifUntethered)).toBe(true);
    expect(await isRead(notifSibling)).toBe(false);
    expect(await isRead(notifOtherWorkspace)).toBe(false);
    expect(await isRead(notifForeignWorkspaceLevel)).toBe(false);
  });

  it("leaves a cookie session sweeping its whole inbox", async () => {
    const res = await appWith(null).request(jsonRequest("POST", "/notifications/mark-all-read"));
    expect(res.status).toBe(200);
    for (const id of [
      notifSelected,
      notifSibling,
      notifOtherWorkspace,
      notifWorkspaceLevel,
      notifForeignWorkspaceLevel,
      notifUntethered,
    ]) {
      expect(await isRead(id)).toBe(true);
    }
  });
});
