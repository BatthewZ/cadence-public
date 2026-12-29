/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  seedInvitation,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../test-utils";
import routes from "../index";
import { deleteTask } from "../tasks/handlers/task-crud";
import { getWorkspaceFreshness } from "./freshness.handler";

type Freshness = {
  workspace: number | null;
  projects: number | null;
  tasks: number | null;
  projectCount: number;
  taskCount: number;
};

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let taskGroupId: string;
let app: Hono<AppEnv>;

beforeAll(async () => {
  vi.stubGlobal("caches", {});
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);
  await seedProject(d1, workspaceId, { name: "Second" });
  taskGroupId = await seedTaskGroup(d1, projectId);

  app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER, { currentProject: { id: projectId, workspaceId } }));
  app.get("/workspaces/:workspaceId/freshness", getWorkspaceFreshness);
  app.delete("/tasks/:taskId", deleteTask);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

async function freshness(): Promise<Freshness> {
  const res = await app.request(`/workspaces/${workspaceId}/freshness`);
  expect(res.status).toBe(200);
  return (await res.json<{ freshness: Freshness }>()).freshness;
}

describe("getWorkspaceFreshness", () => {
  it("counts the workspace's projects and tasks", async () => {
    await seedTask(d1, projectId, taskGroupId);

    expect(await freshness()).toMatchObject({ projectCount: 2, taskCount: 1 });
  });

  it("changes when a task is deleted, even though no updatedAt moves", async () => {
    const doomed = await seedTask(d1, projectId, taskGroupId);
    const before = await freshness();

    expect((await app.request(`/tasks/${doomed}`, { method: "DELETE" })).status).toBe(200);
    const after = await freshness();

    expect(after).not.toEqual(before);
    expect(after.taskCount).toBe(before.taskCount - 1);
  });
});

describe("the workspace timestamp when membership changes", () => {
  const LONG_AGO_SECONDS = 1_750_000_000;
  const MEMBER = TEST_USER_2;
  let sharedWorkspaceId: string;

  async function send(user: TestUserFixture, request: Request): Promise<Response> {
    const api = new Hono<AppEnv>();
    api.use("*", fakeAuth(d1, user));
    api.route("/", routes);
    return await api.request(request, undefined, {});
  }

  async function workspaceTimestamp(): Promise<number | null> {
    const res = await send(
      TEST_USER,
      jsonRequest("GET", `/workspaces/${sharedWorkspaceId}/freshness`)
    );
    expect(res.status).toBe(200);
    return (await res.json<{ freshness: Freshness }>()).freshness.workspace;
  }

  beforeAll(async () => {
    await seedUser(d1, MEMBER);
  });

  beforeEach(async () => {
    sharedWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
    await d1
      .prepare("UPDATE workspace SET updatedAt = ? WHERE id = ?")
      .bind(LONG_AGO_SECONDS, sharedWorkspaceId)
      .run();
    expect(await workspaceTimestamp()).toBe(LONG_AGO_SECONDS * 1000);
  });

  it("moves when a member's role changes", async () => {
    await seedWorkspaceMember(d1, sharedWorkspaceId, MEMBER.id, "member");

    const res = await send(
      TEST_USER,
      jsonRequest("PATCH", `/workspaces/${sharedWorkspaceId}/members/${MEMBER.id}`, {
        role: "admin",
      })
    );

    expect(res.status).toBe(200);
    expect(await workspaceTimestamp()).toBeGreaterThan(LONG_AGO_SECONDS * 1000);
  });

  it("moves when a member is removed", async () => {
    await seedWorkspaceMember(d1, sharedWorkspaceId, MEMBER.id, "member");

    const res = await send(
      TEST_USER,
      jsonRequest("DELETE", `/workspaces/${sharedWorkspaceId}/members/${MEMBER.id}`)
    );

    expect(res.status).toBe(200);
    expect(await workspaceTimestamp()).toBeGreaterThan(LONG_AGO_SECONDS * 1000);
  });

  it("moves when an invitation is accepted, and only for that workspace", async () => {
    const joinedWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
    await d1
      .prepare("UPDATE workspace SET updatedAt = ? WHERE id = ?")
      .bind(LONG_AGO_SECONDS, joinedWorkspaceId)
      .run();
    const invitationId = await seedInvitation(d1, joinedWorkspaceId, { email: MEMBER.email });

    const res = await send(MEMBER, jsonRequest("POST", "/invitations/accept", { invitationId }));

    expect(res.status).toBe(200);
    expect(await workspaceTimestamp()).toBe(LONG_AGO_SECONDS * 1000);
    sharedWorkspaceId = joinedWorkspaceId;
    expect(await workspaceTimestamp()).toBeGreaterThan(LONG_AGO_SECONDS * 1000);
  });

  it("stays put when a role change or a removal is refused", async () => {
    await seedWorkspaceMember(d1, sharedWorkspaceId, MEMBER.id, "admin");
    const owner = `/workspaces/${sharedWorkspaceId}/members/${TEST_USER.id}`;

    expect((await send(MEMBER, jsonRequest("PATCH", owner, { role: "member" }))).status).toBe(403);
    expect((await send(MEMBER, jsonRequest("DELETE", owner))).status).toBe(403);

    expect(await workspaceTimestamp()).toBe(LONG_AGO_SECONDS * 1000);
  });
});
