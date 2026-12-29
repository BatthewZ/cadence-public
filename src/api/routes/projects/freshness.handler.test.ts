/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  TEST_USER,
} from "../../test-utils";
import { deleteTask } from "../tasks/handlers/task-crud";
import { getProjectFreshness } from "./freshness.handler";

type Freshness = {
  project: number | null;
  tasks: number | null;
  taskGroups: number | null;
  taskCount: number;
  taskGroupCount: number;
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
  taskGroupId = await seedTaskGroup(d1, projectId);

  app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER, { currentProject: { id: projectId, workspaceId } }));
  app.get("/projects/:projectId/freshness", getProjectFreshness);
  app.delete("/tasks/:taskId", deleteTask);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

async function freshness(): Promise<Freshness> {
  const res = await app.request(`/projects/${projectId}/freshness`);
  expect(res.status).toBe(200);
  return (await res.json<{ freshness: Freshness }>()).freshness;
}

describe("getProjectFreshness", () => {
  it("counts the project's tasks and task groups", async () => {
    await seedTask(d1, projectId, taskGroupId);
    await seedTask(d1, projectId, taskGroupId);

    expect(await freshness()).toMatchObject({ taskCount: 2, taskGroupCount: 1 });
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
