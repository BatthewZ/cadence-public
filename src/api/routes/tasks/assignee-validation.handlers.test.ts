/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTaskSchema, updateTaskSchema } from "../../../shared/schemas/task";
import type { AppEnv } from "../../env";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  makeTestUser,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  sendAndSettle,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import { completeTask } from "./handlers/completion";
import { createTask, updateTask } from "./handlers/task-crud";
import { duplicateTask } from "./handlers/task-operations";

const WS_OWNER = makeTestUser("ws-owner-no-project-row", "Workspace Owner");
const WS_ADMIN = makeTestUser("ws-admin-no-project-row", "Workspace Admin");
const PLAIN_MEMBER = makeTestUser("ws-plain-member-no-project-row", "Plain Workspace Member");
const STRANGER = makeTestUser("total-stranger-no-relationship", "Total Stranger");

const WS_OWNER_ID = WS_OWNER.id;
const WS_ADMIN_ID = WS_ADMIN.id;
const PLAIN_MEMBER_ID = PLAIN_MEMBER.id;
const STRANGER_ID = STRANGER.id;

async function notificationsFor(
  d1: D1Database,
  userId: string
): Promise<{ type: string; title: string; taskId: string | null }[]> {
  const { results } = await d1
    .prepare(
      "SELECT type, title, taskId FROM notification WHERE userId = ? ORDER BY createdAt DESC"
    )
    .bind(userId)
    .all<{ type: string; title: string; taskId: string | null }>();
  return results;
}

async function storedAssignee(d1: D1Database, taskId: string): Promise<string | null | undefined> {
  const row = await d1
    .prepare("SELECT assigneeId FROM task WHERE id = ?")
    .bind(taskId)
    .first<{ assigneeId: string | null }>();
  return row === null ? undefined : row.assigneeId;
}

async function tasksTitled(d1: D1Database, projectId: string, title: string): Promise<number> {
  const row = await d1
    .prepare("SELECT COUNT(*) AS n FROM task WHERE projectId = ? AND title = ?")
    .bind(projectId, title)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let taskGroupId: string;
let completionGroupId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  for (const u of [WS_OWNER, WS_ADMIN, PLAIN_MEMBER, STRANGER]) {
    await seedUser(d1, u);
  }

  workspaceId = await seedWorkspace(d1, WS_OWNER_ID);
  await seedWorkspaceMember(d1, workspaceId, WS_ADMIN_ID, "admin");
  await seedWorkspaceMember(d1, workspaceId, TEST_USER.id, "member");
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");
  await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER_ID, "member");

  projectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, TEST_USER.id, "admin");
  await seedProjectMember(d1, projectId, TEST_USER_2.id, "member");

  taskGroupId = await seedTaskGroup(d1, projectId, { name: "To Do" });
  completionGroupId = await seedTaskGroup(d1, projectId, {
    name: "Done",
    isCompletionGroup: true,
  });
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await d1.prepare("DELETE FROM notification").run();
});

const auth = () =>
  fakeAuth(d1, TEST_USER, {
    workspaceMembership: { id: "wm-actor", workspaceId, role: "member" },
    currentProject: { id: projectId, workspaceId },
  });

function createApp() {
  const app = new Hono<AppEnv>();
  app.post("/projects/:projectId/tasks", auth(), validateBody(createTaskSchema), createTask);
  return app;
}

function updateApp() {
  const app = new Hono<AppEnv>();
  app.patch("/tasks/:taskId", auth(), validateBody(updateTaskSchema), updateTask);
  return app;
}

function postTask(body: Record<string, unknown>) {
  return sendAndSettle(createApp(), jsonRequest("POST", `/projects/${projectId}/tasks`, body));
}

function patchTask(taskId: string, body: Record<string, unknown>) {
  return sendAndSettle(updateApp(), jsonRequest("PATCH", `/tasks/${taskId}`, body));
}

describe("createTask — assignee validation", () => {
  it("assigns to a direct project member", async () => {
    const res = await postTask({
      title: "Assigned to a project member",
      taskGroupId,
      assigneeId: TEST_USER_2.id,
    });

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(TEST_USER_2.id);
    expect(await storedAssignee(d1, body.task.id)).toBe(TEST_USER_2.id);

    const notes = await notificationsFor(d1, TEST_USER_2.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.type).toBe("task_assigned");
  });

  it("assigns to the workspace OWNER even with no project_member row", async () => {
    const res = await postTask({
      title: "Assigned to the workspace owner",
      taskGroupId,
      assigneeId: WS_OWNER_ID,
    });

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(WS_OWNER_ID);
    expect(await storedAssignee(d1, body.task.id)).toBe(WS_OWNER_ID);
    expect(await notificationsFor(d1, WS_OWNER_ID)).toHaveLength(1);
  });

  it("assigns to a workspace ADMIN even with no project_member row", async () => {
    const res = await postTask({
      title: "Assigned to a workspace admin",
      taskGroupId,
      assigneeId: WS_ADMIN_ID,
    });

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(WS_ADMIN_ID);
    expect(await storedAssignee(d1, body.task.id)).toBe(WS_ADMIN_ID);
    expect(await notificationsFor(d1, WS_ADMIN_ID)).toHaveLength(1);
  });

  it("rejects a total stranger with 400 and creates NO task and NO notification", async () => {
    const title = "SECRET: Q4 layoffs list - legal review";
    const res = await postTask({ title, taskGroupId, assigneeId: STRANGER_ID });

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/assignee must have access to this project/i);

    expect(await tasksTitled(d1, projectId, title)).toBe(0);
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
  });

  it("rejects a plain workspace member who is not on the project", async () => {
    const title = "Not for a non-project workspace member";
    const res = await postTask({ title, taskGroupId, assigneeId: PLAIN_MEMBER_ID });

    expect(res.status).toBe(400);
    expect(await tasksTitled(d1, projectId, title)).toBe(0);
    expect(await notificationsFor(d1, PLAIN_MEMBER_ID)).toEqual([]);
  });

  it("rejects a user id that does not exist at all", async () => {
    const title = "Assigned to nobody real";
    const res = await postTask({ title, taskGroupId, assigneeId: "no-such-user-id" });

    expect(res.status).toBe(400);
    expect(await tasksTitled(d1, projectId, title)).toBe(0);
  });

  it("creates an unassigned task when assigneeId is omitted", async () => {
    const res = await postTask({ title: "Unassigned on create", taskGroupId });

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBeNull();
    expect(await storedAssignee(d1, body.task.id)).toBeNull();
  });

  it("creates an unassigned task when assigneeId is explicitly null", async () => {
    const res = await postTask({ title: "Explicit null on create", taskGroupId, assigneeId: null });

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBeNull();
  });

  it("still self-assigns the creator when the project has autoAssignCreator", async () => {
    const autoProjectId = await seedProject(d1, workspaceId, { autoAssignCreator: true });
    await seedProjectMember(d1, autoProjectId, TEST_USER.id, "admin");
    const autoGroupId = await seedTaskGroup(d1, autoProjectId, { name: "Auto" });

    const res = await sendAndSettle(
      createApp(),
      jsonRequest("POST", `/projects/${autoProjectId}/tasks`, {
        title: "Auto assigned",
        taskGroupId: autoGroupId,
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(TEST_USER.id);
  });
});

describe("updateTask — assignee validation", () => {
  it("reassigns to a project member", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, { title: "Reassign me" });

    const res = await patchTask(taskId, { assigneeId: TEST_USER_2.id });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(TEST_USER_2.id);
    expect(await notificationsFor(d1, TEST_USER_2.id)).toHaveLength(1);
  });

  it("reassigns to the workspace OWNER with no project_member row", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, { title: "Owner takes this" });

    const res = await patchTask(taskId, { assigneeId: WS_OWNER_ID });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(WS_OWNER_ID);
    expect(await notificationsFor(d1, WS_OWNER_ID)).toHaveLength(1);
  });

  it("reassigns to a workspace ADMIN with no project_member row", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, { title: "Admin takes this" });

    const res = await patchTask(taskId, { assigneeId: WS_ADMIN_ID });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(WS_ADMIN_ID);
  });

  it("rejects a stranger with 400, leaves the stored assignee untouched, notifies nobody", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "CONFIDENTIAL: acquisition terms",
      assigneeId: TEST_USER_2.id,
    });

    const res = await patchTask(taskId, { assigneeId: STRANGER_ID });

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/assignee must have access to this project/i);

    expect(await storedAssignee(d1, taskId)).toBe(TEST_USER_2.id);
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
  });

  it("rejects a plain workspace member who is not on the project", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, { title: "Nope" });

    const res = await patchTask(taskId, { assigneeId: PLAIN_MEMBER_ID });

    expect(res.status).toBe(400);
    expect(await storedAssignee(d1, taskId)).toBeNull();
    expect(await notificationsFor(d1, PLAIN_MEMBER_ID)).toEqual([]);
  });

  it("clears the assignee when assigneeId is null", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Unassign me",
      assigneeId: TEST_USER_2.id,
    });

    const res = await patchTask(taskId, { assigneeId: null });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBeNull();
  });

  it("leaves the assignee alone when the field is absent from the payload", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Title only edit",
      assigneeId: TEST_USER_2.id,
    });

    const res = await patchTask(taskId, { title: "Retitled" });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(TEST_USER_2.id);
  });

  it("accepts re-sending the CURRENT assignee even when that assignee is now stale", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Legacy assignment",
      assigneeId: STRANGER_ID,
    });

    const res = await patchTask(taskId, { assigneeId: STRANGER_ID, title: "Legacy assignment v2" });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(STRANGER_ID);
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
  });

  it("self-assignment by the caller succeeds", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, { title: "Mine now" });

    const res = await patchTask(taskId, { assigneeId: TEST_USER.id });

    expect(res.status).toBe(200);
    expect(await storedAssignee(d1, taskId)).toBe(TEST_USER.id);
  });
});

describe("duplicateTask — inherited assignee", () => {
  function duplicateApp() {
    const app = new Hono<AppEnv>();
    app.post("/tasks/:taskId/duplicate", auth(), duplicateTask);
    return app;
  }

  it("carries a valid assignee onto the copy and notifies them", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Duplicate with valid assignee",
      assigneeId: TEST_USER_2.id,
    });

    const res = await sendAndSettle(
      duplicateApp(),
      jsonRequest("POST", `/tasks/${taskId}/duplicate`)
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(TEST_USER_2.id);
    expect(await storedAssignee(d1, body.task.id)).toBe(TEST_USER_2.id);
    expect(await notificationsFor(d1, TEST_USER_2.id)).toHaveLength(1);
  });

  it("carries a workspace-owner assignee (no project_member row) onto the copy", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Duplicate owned by the workspace owner",
      assigneeId: WS_OWNER_ID,
    });

    const res = await sendAndSettle(
      duplicateApp(),
      jsonRequest("POST", `/tasks/${taskId}/duplicate`)
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBe(WS_OWNER_ID);
  });

  it("drops a stale assignee from the copy and sends no notification", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "SECRET: board deck",
      assigneeId: STRANGER_ID,
    });

    const res = await sendAndSettle(
      duplicateApp(),
      jsonRequest("POST", `/tasks/${taskId}/duplicate`)
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ task: { id: string; assigneeId: string | null } }>();
    expect(body.task.assigneeId).toBeNull();
    expect(await storedAssignee(d1, body.task.id)).toBeNull();
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
    expect(await storedAssignee(d1, taskId)).toBe(STRANGER_ID);
  });
});

describe("completeTask — assignee notification", () => {
  function completeApp() {
    const app = new Hono<AppEnv>();
    app.post("/tasks/:taskId/complete", auth(), completeTask);
    return app;
  }

  function complete(taskId: string) {
    return sendAndSettle(completeApp(), jsonRequest("POST", `/tasks/${taskId}/complete`));
  }

  async function makeRecurring(taskId: string): Promise<void> {
    await d1
      .prepare("UPDATE task SET recurrence_rule = ?, recurrence_series_id = ? WHERE id = ?")
      .bind(JSON.stringify({ frequency: "daily", interval: 1 }), crypto.randomUUID(), taskId)
      .run();
  }

  async function spawnedChildOf(d1db: D1Database, taskId: string) {
    return d1db
      .prepare("SELECT id, assigneeId, title FROM task WHERE recurrence_parent_id = ?")
      .bind(taskId)
      .first<{ id: string; assigneeId: string | null; title: string }>();
  }

  it("notifies a valid assignee that their task was completed", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Complete me",
      assigneeId: TEST_USER_2.id,
    });

    expect((await complete(taskId)).status).toBe(200);

    const notes = await notificationsFor(d1, TEST_USER_2.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.type).toBe("task_completed");
  });

  it("notifies a workspace-owner assignee with no project_member row", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Owner's task completed",
      assigneeId: WS_OWNER_ID,
    });

    expect((await complete(taskId)).status).toBe(200);
    expect(await notificationsFor(d1, WS_OWNER_ID)).toHaveLength(1);
  });

  it("sends no completion notification to a stale assignee", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "SECRET: severance schedule",
      assigneeId: STRANGER_ID,
    });

    expect((await complete(taskId)).status).toBe(200);
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
  });

  it("carries a valid assignee onto a spawned recurring instance and notifies them", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Recurring standup",
      assigneeId: TEST_USER_2.id,
      dueDate: new Date("2026-01-01"),
    });
    await makeRecurring(taskId);

    expect((await complete(taskId)).status).toBe(200);

    const child = await spawnedChildOf(d1, taskId);
    expect(child?.assigneeId).toBe(TEST_USER_2.id);

    const notes = await notificationsFor(d1, TEST_USER_2.id);
    expect(notes.map((n) => n.type).sort()).toEqual(["task_assigned", "task_completed"]);
  });

  it("spawns the next recurring instance UNASSIGNED when the assignee is stale, notifying nobody", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "SECRET: weekly layoff review",
      assigneeId: STRANGER_ID,
      dueDate: new Date("2026-01-01"),
    });
    await makeRecurring(taskId);

    expect((await complete(taskId)).status).toBe(200);

    const child = await spawnedChildOf(d1, taskId);
    expect(child).not.toBeNull();
    expect(child?.assigneeId).toBeNull();
    expect(await notificationsFor(d1, STRANGER_ID)).toEqual([]);
  });

  it("keeps the completion group move and spawn working while filtering (regression guard)", async () => {
    const taskId = await seedTask(d1, projectId, taskGroupId, {
      title: "Recurring with owner assignee",
      assigneeId: WS_OWNER_ID,
      dueDate: new Date("2026-01-01"),
    });
    await makeRecurring(taskId);

    const res = await complete(taskId);
    expect(res.status).toBe(200);
    const body = await res.json<{ task: { taskGroupId: string; completed: boolean } }>();
    expect(body.task.completed).toBe(true);
    expect(body.task.taskGroupId).toBe(completionGroupId);

    const child = await spawnedChildOf(d1, taskId);
    expect(child?.assigneeId).toBe(WS_OWNER_ID);
  });
});
