/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
} from "../../test-utils";
import taskGroupRoutes from "./task-groups.routes";

const OWNER = makeTestUser("owner", "Owner");

const send = {} as Record<"owner", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let d1: D1Database;
let here: { workspaceId: string; projectId: string; taskGroupId: string };
let changingProjectId: string;
let targetGroupId: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, OWNER);
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  const projectId = await seedProject(d1, workspaceId, { name: "Kites" });
  const taskGroupId = await seedTaskGroup(d1, projectId, { name: "To Do", position: "a1" });
  await seedTaskGroup(d1, projectId, { position: "a2", isCompletionGroup: true });
  await seedTask(d1, projectId, taskGroupId);
  here = { workspaceId, projectId, taskGroupId };
  changingProjectId = await seedProject(d1, workspaceId);
  targetGroupId = await seedTaskGroup(d1, changingProjectId, { position: "a1" });
  send.owner = documentedApi(taskGroupRoutes, fakeAuth(d1, OWNER));
});

afterAll(async () => {
  await dispose();
});

const newGroup = async () => ({
  taskGroupId: await seedTaskGroup(d1, changingProjectId, { name: "Doing" }),
});

describe("task-group replies are as declared", () => {
  itRepliesAsDeclared({
    routes: taskGroupRoutes,
    send,
    here: () => here,
    cases: [
      [
        "POST /projects/{projectId}/task-groups 201",
        "with a color and an id",
        () => ({
          params: { projectId: changingProjectId },
          body: { id: crypto.randomUUID(), name: "Later", color: "#ff5733" },
        }),
        { taskGroup: { name: "Later", color: "#ff5733", isCompletionGroup: false } },
      ],
      [
        "GET /projects/{projectId}/task-groups 200",
        "with task counts",
        () => ({}),
        { taskGroups: [{ name: "To Do", taskCount: 1 }, { taskCount: 0 }] },
      ],
      [
        "GET /workspaces/{workspaceId}/task-groups 200",
        "leaving out unknown projects",
        () => ({ query: `projectIds=${here.projectId},${crypto.randomUUID()}` }),
        { taskGroups: [{ name: "To Do", projectName: "Kites" }, { isCompletionGroup: true }] },
      ],
      [
        "PATCH /task-groups/{taskGroupId} 200",
        "removing the color",
        async () => ({
          params: await newGroup(),
          body: { name: "Doing now", color: null, isCompletionGroup: true },
        }),
        { taskGroup: { name: "Doing now", color: null, isCompletionGroup: true } },
      ],
      [
        "PATCH /task-groups/{taskGroupId} 400",
        "for a color that isn't hex",
        () => ({ body: { color: "red" } }),
        { error: "Validation failed", details: [{ path: "color" }] },
      ],
      [
        "DELETE /task-groups/{taskGroupId} 200",
        "naming a group for its tasks",
        async () => ({ params: await newGroup(), query: `targetGroupId=${targetGroupId}` }),
        { ok: true },
      ],
      [
        "PATCH /task-groups/{taskGroupId}/reorder 200",
        "to a free position",
        async () => ({ params: await newGroup(), body: { position: "a1V" } }),
        { taskGroup: { position: "a1V" } },
      ],
    ],
  });
});
