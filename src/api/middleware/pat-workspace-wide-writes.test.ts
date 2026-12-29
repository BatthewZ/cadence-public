/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ApiToken } from "../../db/schema";
import type { AppEnv } from "../env";
import type { EmailMessage, EmailSendResult } from "../lib/email/types";

const mockEmailSend = vi.fn<(msg: EmailMessage) => Promise<EmailSendResult>>(() =>
  Promise.resolve({ id: "test-email-id" })
);
vi.mock("../lib/email", () => ({
  createEmailService: vi.fn(() => ({ send: mockEmailSend })),
}));

import workspaceRoutes from "../routes/workspaces/workspaces.routes";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";

let d1: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);
});

afterAll(async () => {
  await dispose();
});

function pat(workspaceId: string, overrides: Partial<ApiToken>): ApiToken {
  return fakePat({
    id: "tok_ws_wide",
    workspaceId,
    name: "ws-wide-test",
    ...overrides,
  });
}

function appWith(token: ApiToken | null) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER, { apiToken: token, requestId: "pat-ws-wide-test" }));
  app.route("/", workspaceRoutes);
  return app;
}

async function seedFixture(slug: string) {
  const workspaceId = await seedWorkspace(d1, TEST_USER.id, {
    name: `WS ${slug}`,
    slug,
  });
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

  const selected = await seedProject(d1, workspaceId, { name: "Selected" });
  const denied = await seedProject(d1, workspaceId, { name: "Denied" });
  for (const projectId of [selected, denied]) {
    const groupId = await seedTaskGroup(d1, projectId);
    await seedTask(d1, projectId, groupId, { title: `task in ${projectId}` });
    await seedProjectMember(d1, projectId, TEST_USER_2.id, "member");
  }
  return { workspaceId, selected, denied };
}

const narrow = (workspaceId: string, projectId: string) =>
  pat(workspaceId, {
    id: "tok_narrow",
    projectScope: "selected",
    projectIds: JSON.stringify([projectId]),
  });

const all = (workspaceId: string) => pat(workspaceId, { id: "tok_all" });

async function counts(workspaceId: string) {
  const one = async (sql: string, ...binds: string[]) =>
    (
      await d1
        .prepare(sql)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? 0;
  return {
    workspaces: await one("SELECT COUNT(*) AS n FROM workspace WHERE id = ?", workspaceId),
    projects: await one("SELECT COUNT(*) AS n FROM project WHERE workspaceId = ?", workspaceId),
    tasks: await one(
      "SELECT COUNT(*) AS n FROM task WHERE projectId IN (SELECT id FROM project WHERE workspaceId = ?)",
      workspaceId
    ),
  };
}

describe("DELETE /workspaces/:workspaceId", () => {
  it("refuses a project-narrowed token, destroying nothing", async () => {
    const { workspaceId, selected } = await seedFixture("del-narrow");

    const res = await appWith(narrow(workspaceId, selected)).request(`/workspaces/${workspaceId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await counts(workspaceId)).toEqual({
      workspaces: 1,
      projects: 2,
      tasks: 2,
    });
  });

  it("still lets an all-scope token delete the workspace", async () => {
    const { workspaceId } = await seedFixture("del-all");

    const res = await appWith(all(workspaceId)).request(`/workspaces/${workspaceId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await counts(workspaceId)).toEqual({
      workspaces: 0,
      projects: 0,
      tasks: 0,
    });
  });

  it("still lets a cookie session delete the workspace", async () => {
    const { workspaceId } = await seedFixture("del-cookie");

    const res = await appWith(null).request(`/workspaces/${workspaceId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await counts(workspaceId)).toEqual({
      workspaces: 0,
      projects: 0,
      tasks: 0,
    });
  });
});

describe("DELETE /workspaces/:workspaceId/members/:userId", () => {
  async function memberRows(workspaceId: string) {
    const one = async (sql: string, ...binds: string[]) =>
      (
        await d1
          .prepare(sql)
          .bind(...binds)
          .first<{ n: number }>()
      )?.n ?? 0;
    return {
      workspaceMember: await one(
        "SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?",
        workspaceId,
        TEST_USER_2.id
      ),
      projectMember: await one(
        "SELECT COUNT(*) AS n FROM project_member WHERE userId = ? AND projectId IN (SELECT id FROM project WHERE workspaceId = ?)",
        TEST_USER_2.id,
        workspaceId
      ),
    };
  }

  it("refuses a project-narrowed token, revoking nothing anywhere", async () => {
    const { workspaceId, selected } = await seedFixture("rm-narrow");

    const res = await appWith(narrow(workspaceId, selected)).request(
      `/workspaces/${workspaceId}/members/${TEST_USER_2.id}`,
      { method: "DELETE" }
    );

    expect(res.status).toBe(403);
    expect(await memberRows(workspaceId)).toEqual({
      workspaceMember: 1,
      projectMember: 2,
    });
  });

  it("still lets an all-scope token revoke across every project", async () => {
    const { workspaceId } = await seedFixture("rm-all");

    const res = await appWith(all(workspaceId)).request(
      `/workspaces/${workspaceId}/members/${TEST_USER_2.id}`,
      { method: "DELETE" }
    );

    expect(res.status).toBe(200);
    expect(await memberRows(workspaceId)).toEqual({
      workspaceMember: 0,
      projectMember: 0,
    });
  });

  it("still lets a cookie session revoke across every project", async () => {
    const { workspaceId } = await seedFixture("rm-cookie");

    const res = await appWith(null).request(
      `/workspaces/${workspaceId}/members/${TEST_USER_2.id}`,
      { method: "DELETE" }
    );

    expect(res.status).toBe(200);
    expect(await memberRows(workspaceId)).toEqual({
      workspaceMember: 0,
      projectMember: 0,
    });
  });
});

describe("GET /workspaces", () => {
  it("shows a token only the workspace it is bound to, whatever its project scope", async () => {
    const bound = await seedFixture("list-bound");
    const other = await seedFixture("list-other");

    for (const token of [narrow(bound.workspaceId, bound.selected), all(bound.workspaceId)]) {
      const res = await appWith(token).request("/workspaces");
      expect(res.status).toBe(200);
      const body = await res.json<{ workspaces: { id: string; name: string }[] }>();

      expect(body.workspaces.map((w) => w.id)).toEqual([bound.workspaceId]);
      expect(JSON.stringify(body)).not.toContain(other.workspaceId);
      expect(JSON.stringify(body)).not.toContain("WS list-other");
    }
  });

  it("still shows a cookie session every workspace it belongs to", async () => {
    const a = await seedFixture("list-cookie-a");
    const b = await seedFixture("list-cookie-b");

    const res = await appWith(null).request("/workspaces");

    expect(res.status).toBe(200);
    const body = await res.json<{ workspaces: { id: string; memberCount: number }[] }>();
    const ids = body.workspaces.map((w) => w.id);
    expect(ids).toContain(a.workspaceId);
    expect(ids).toContain(b.workspaceId);
    expect(body.workspaces.find((w) => w.id === a.workspaceId)?.memberCount).toBe(2);
  });
});
