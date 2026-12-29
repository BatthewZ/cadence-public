/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  seedProject,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  sendAndSettle,
  TEST_USER,
} from "../../test-utils";
import taskRoutes from "./tasks.routes";

const DAILY = { frequency: "daily", interval: 1 };

interface TaskBody {
  id: string;
  recurrenceRule: unknown;
}

let d1: D1Database;
let dispose: () => Promise<void>;
let projectId: string;
let todo: string;
let done: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  projectId = await seedProject(d1, await seedWorkspace(d1, TEST_USER.id));
  todo = await seedTaskGroup(d1, projectId, { name: "To Do", position: "a0" });
  done = await seedTaskGroup(d1, projectId, {
    name: "Done",
    isCompletionGroup: true,
    position: "a1",
  });
});

afterAll(async () => {
  await dispose();
});

async function call<T = { task: TaskBody }>(method: string, path: string, body?: unknown) {
  const app = new Hono<AppEnv>().use("*", fakeAuth(d1)).route("/", taskRoutes);
  const res = await sendAndSettle(app, jsonRequest(method, path, body));
  return res.json<T>();
}

async function createTask(recurrenceRule: object | null) {
  const { task } = await call("POST", `/projects/${projectId}/tasks`, {
    title: "Stand-up",
    taskGroupId: todo,
    dueDate: "2099-01-05",
    recurrenceRule,
  });
  return task;
}

describe("the recurrence rule in task responses", () => {
  it.each([
    { stored: "a rule", rule: DAILY },
    { stored: "no rule", rule: null },
  ])("is the same object or null from every endpoint for $stored", async ({ rule }) => {
    const { id, recurrenceRule } = await createTask(rule);
    const path = `/tasks/${id}`;
    const { tasks } = await call<{ tasks: TaskBody[] }>("GET", `/projects/${projectId}/tasks`);

    const answers = {
      create: recurrenceRule,
      list: tasks.find((row) => row.id === id)?.recurrenceRule,
      get: (await call("GET", path)).task.recurrenceRule,
      update: (await call("PATCH", path, { title: "Daily stand-up" })).task.recurrenceRule,
      descriptionConflict: (
        await call("PATCH", path, { description: "New", descriptionBase: "Other" })
      ).task.recurrenceRule,
      duplicate: (await call("POST", `${path}/duplicate`)).task.recurrenceRule,
      complete: (await call("POST", `${path}/complete`)).task.recurrenceRule,
      completeAgain: (await call("POST", `${path}/complete`)).task.recurrenceRule,
      uncomplete: (await call("POST", `${path}/uncomplete`)).task.recurrenceRule,
      uncompleteAgain: (await call("POST", `${path}/uncomplete`)).task.recurrenceRule,
      move: (await call("PATCH", `${path}/move`, { taskGroupId: done, position: "a5" })).task
        .recurrenceRule,
    };

    expect(answers).toEqual(
      Object.fromEntries(Object.keys(answers).map((endpoint) => [endpoint, rule]))
    );
  });
});
