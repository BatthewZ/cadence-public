/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../../env";
import { MAX_WEBHOOKS_PER_WORKSPACE } from "../../lib/webhooks";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  seedProject,
  seedProjectMember,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import projectRoutes from "./projects.routes";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId, { name: "Webhook Test Project" });
  await seedUser(d1, TEST_USER_2);
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");
  await seedProjectMember(d1, projectId, TEST_USER_2.id, "admin");
});

afterAll(async () => {
  await dispose();
});

function buildApp() {
  const app = new Hono<AppEnv>();
  app.use("/*", fakeAuth(d1, TEST_USER_2));
  app.route("/", projectRoutes);
  return app;
}

describe("listProjectWebhooks", () => {
  it("returns only webhooks scoped to the project", async () => {
    await seedWebhook(d1, workspaceId, {
      id: "proj-wh-list-1",
      name: "Project Hook",
      projectId,
    });
    await seedWebhook(d1, workspaceId, {
      id: "ws-wh-list-1",
      name: "Workspace Hook",
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks`,
      jsonRequest("GET", `/projects/${projectId}/webhooks`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ webhooks: { id: string; name: string }[] }>();
    const ids = body.webhooks.map((w) => w.id);
    expect(ids).toContain("proj-wh-list-1");
    expect(ids).not.toContain("ws-wh-list-1");
  });

  it("omits the secret field from listed webhooks", async () => {
    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks`,
      jsonRequest("GET", `/projects/${projectId}/webhooks`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ webhooks: Record<string, unknown>[] }>();
    for (const wh of body.webhooks) {
      expect(wh).not.toHaveProperty("secret");
    }
  });
});

describe("createProjectWebhook", () => {
  it("creates a webhook scoped to the project and returns 201 with secret", async () => {
    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks`,
      jsonRequest("POST", `/projects/${projectId}/webhooks`, {
        name: "New Project Webhook",
        url: "https://example.com/hook",
        events: ["task.created"],
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ webhook: { id: string; projectId: string; secret: string } }>();
    expect(body.webhook.projectId).toBe(projectId);
    expect(body.webhook.secret).toBeTruthy();
  });

  it("rejects workspace-scoped events", async () => {
    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks`,
      jsonRequest("POST", `/projects/${projectId}/webhooks`, {
        name: "Bad Webhook",
        url: "https://example.com/hook",
        events: ["workspace.updated"],
      })
    );

    expect(res.status).toBe(400);
  });
});

describe("getProjectWebhook", () => {
  it("returns webhook detail with deliveries", async () => {
    const hook = await seedWebhook(d1, workspaceId, {
      id: "proj-wh-detail",
      name: "Detail Hook",
      projectId,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${hook.id}`,
      jsonRequest("GET", `/projects/${projectId}/webhooks/${hook.id}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ webhook: { id: string; name: string }; deliveries: unknown[] }>();
    expect(body.webhook.id).toBe("proj-wh-detail");
    expect(body.webhook.name).toBe("Detail Hook");
    expect(Array.isArray(body.deliveries)).toBe(true);
  });

  it("returns 404 for a webhook from another project", async () => {
    const otherProject = await seedProject(d1, workspaceId, { name: "Other" });
    const otherHook = await seedWebhook(d1, workspaceId, {
      id: "other-proj-wh",
      name: "Other Hook",
      projectId: otherProject,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${otherHook.id}`,
      jsonRequest("GET", `/projects/${projectId}/webhooks/${otherHook.id}`)
    );

    expect(res.status).toBe(404);
  });
});

describe("updateProjectWebhook", () => {
  it("updates webhook fields", async () => {
    const hook = await seedWebhook(d1, workspaceId, {
      id: "proj-wh-update",
      name: "Before Update",
      projectId,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${hook.id}`,
      jsonRequest("PATCH", `/projects/${projectId}/webhooks/${hook.id}`, {
        name: "After Update",
        active: false,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ webhook: { name: string; active: boolean } }>();
    expect(body.webhook.name).toBe("After Update");
    expect(body.webhook.active).toBe(false);
  });

  it("rejects workspace-scoped events on update", async () => {
    const hook = await seedWebhook(d1, workspaceId, {
      id: "proj-wh-bad-update",
      name: "Bad Update",
      projectId,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${hook.id}`,
      jsonRequest("PATCH", `/projects/${projectId}/webhooks/${hook.id}`, {
        events: ["workspace.updated"],
      })
    );

    expect(res.status).toBe(400);
  });
});

describe("deleteProjectWebhook", () => {
  it("deletes the webhook and returns 204", async () => {
    const hook = await seedWebhook(d1, workspaceId, {
      id: "proj-wh-delete",
      name: "To Delete",
      projectId,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${hook.id}`,
      jsonRequest("DELETE", `/projects/${projectId}/webhooks/${hook.id}`)
    );

    expect(res.status).toBe(204);

    const check = await d1.prepare("SELECT id FROM webhook WHERE id = ?").bind(hook.id).first();
    expect(check).toBeNull();
  });

  it("returns 404 for a webhook from another project", async () => {
    const otherProject = await seedProject(d1, workspaceId, { name: "Other Delete" });
    const otherHook = await seedWebhook(d1, workspaceId, {
      id: "other-proj-wh-del",
      name: "Other Delete Hook",
      projectId: otherProject,
    });

    const app = buildApp();
    const res = await app.request(
      `/projects/${projectId}/webhooks/${otherHook.id}`,
      jsonRequest("DELETE", `/projects/${projectId}/webhooks/${otherHook.id}`)
    );

    expect(res.status).toBe(404);
  });
});

describe("testProjectWebhook", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the project in the test payload", async () => {
    const hook = await seedWebhook(d1, workspaceId, { name: "Test Hook", projectId });
    const send = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("OK", { status: 200 }));

    const res = await buildApp().request(
      jsonRequest("POST", `/projects/${projectId}/webhooks/${hook.id}/test`)
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      delivery: { success: true, statusCode: 200, response: "OK" },
    });
    expect(JSON.parse(send.mock.calls[0][1]!.body as string)).toMatchObject({
      event: "webhook.test",
      workspace: { id: workspaceId },
      project: { id: projectId },
    });
  });
});

describe("what a project admin can reach", () => {
  const readRow = (id: string) =>
    d1.prepare("SELECT * FROM webhook WHERE id = ?").bind(id).first<Record<string, unknown>>();

  const requests = [
    ["GET", "", undefined],
    ["PATCH", "", { name: "Taken over", regenerateSecret: true }],
    ["DELETE", "", undefined],
    ["POST", "/test", undefined],
  ] as const;

  it.each(requests)(
    "answers 404 to %s%s on a sibling project's or a workspace-wide webhook and leaves it alone",
    async (method, suffix, body) => {
      const sibling = await seedProject(d1, workspaceId, { name: "Sibling" });
      const outside = [
        await seedWebhook(d1, workspaceId, { name: "Sibling hook", projectId: sibling }),
        await seedWebhook(d1, workspaceId, { name: "Workspace hook" }),
      ];
      const send = vi.spyOn(globalThis, "fetch");

      for (const { id } of outside) {
        const before = await readRow(id);
        const res = await buildApp().request(
          jsonRequest(method, `/projects/${projectId}/webhooks/${id}${suffix}`, body)
        );
        expect(res.status).toBe(404);
        expect(await res.json()).toMatchObject({ error: "Webhook not found" });
        expect(await readRow(id)).toEqual(before);
        await d1.prepare("DELETE FROM webhook WHERE id = ?").bind(id).run();
      }

      expect(send).not.toHaveBeenCalled();
      send.mockRestore();
    }
  );

  it("keeps a webhook in the project whatever projectId the body names", async () => {
    const sibling = crypto.randomUUID();
    await seedProject(d1, workspaceId, { id: sibling, name: "Named in the body" });

    const createdRes = await buildApp().request(
      jsonRequest("POST", `/projects/${projectId}/webhooks`, {
        name: "Stays here",
        url: "https://example.com/hook",
        events: ["task.created"],
        projectId: sibling,
      })
    );
    expect(createdRes.status).toBe(201);
    const { webhook } = await createdRes.json<{ webhook: { id: string; projectId: string } }>();
    expect(webhook.projectId).toBe(projectId);

    for (const target of [sibling, null]) {
      const res = await buildApp().request(
        jsonRequest("PATCH", `/projects/${projectId}/webhooks/${webhook.id}`, { projectId: target })
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ webhook: { projectId } });
    }
  });
});

describe("rules shared with workspace webhooks", () => {
  it("refuses a private address on create and on update", async () => {
    const hook = await seedWebhook(d1, workspaceId, { name: "Safe URL", projectId });
    const url = "https://192.168.1.1/webhook";

    const created = await buildApp().request(
      jsonRequest("POST", `/projects/${projectId}/webhooks`, {
        name: "Private",
        url,
        events: ["task.created"],
      })
    );
    const updated = await buildApp().request(
      jsonRequest("PATCH", `/projects/${projectId}/webhooks/${hook.id}`, { url })
    );

    for (const res of [created, updated]) {
      expect(res.status).toBe(400);
      expect((await res.json<{ error: string }>()).error).toContain("private");
    }
  });

  it("shows a regenerated secret once, uncached", async () => {
    const hook = await seedWebhook(d1, workspaceId, { name: "Rotate", projectId });
    const path = `/projects/${projectId}/webhooks/${hook.id}`;

    const rotated = await buildApp().request(
      jsonRequest("PATCH", path, { regenerateSecret: true })
    );
    expect(rotated.headers.get("Cache-Control")).toBe("no-store");
    const { webhook } = await rotated.json<{ webhook: { secret: string } }>();
    expect(webhook.secret).toMatch(/^[0-9a-f]{64}$/);

    const read = await buildApp().request(jsonRequest("GET", path));
    expect((await read.json<{ webhook: object }>()).webhook).not.toHaveProperty("secret");
  });

  it("counts every webhook in the workspace towards the limit", async () => {
    const fullWorkspace = await seedWorkspace(d1, TEST_USER_2.id, { name: "Full" });
    const fullProject = await seedProject(d1, fullWorkspace, { name: "Full project" });
    for (let i = 0; i < MAX_WEBHOOKS_PER_WORKSPACE; i++) {
      await seedWebhook(d1, fullWorkspace, { name: `Hook ${i}` });
    }

    const res = await buildApp().request(
      jsonRequest("POST", `/projects/${fullProject}/webhooks`, {
        name: "One too many",
        url: "https://example.com/hook",
        events: ["task.created"],
      })
    );
    expect(res.status).toBe(409);
  });
});
