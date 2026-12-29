/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiToken } from "../../db/schema";
import type { AppEnv } from "../env";
import taskGroupRoutes from "../routes/task-groups/task-groups.routes";
import taskRoutes from "../routes/tasks/tasks.routes";
import uploadRoutes from "../routes/uploads/uploads.routes";
import {
  createTestD1WithR2,
  fakeAuth,
  fakePat,
  jsonRequest,
  seedComment,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";

let d1: D1Database;
let storage: R2Bucket;
let dispose: () => Promise<void>;

let wsA: string;
let projSelected: string;
let projSibling: string;

let wsB: string;
let projOther: string;

let groupSelected: string;
let groupSibling: string;
let groupOther: string;
let taskSelected: string;
let taskSibling: string;
let taskOther: string;

beforeAll(async () => {
  ({ d1, storage, dispose } = await createTestD1WithR2());

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);

  wsA = await seedWorkspace(d1, TEST_USER.id, { name: "Workspace A" });
  projSelected = await seedProject(d1, wsA, { name: "Selected Project" });
  projSibling = await seedProject(d1, wsA, { name: "Sibling Project" });

  wsB = await seedWorkspace(d1, TEST_USER_2.id, { name: "Workspace B" });
  await seedWorkspaceMember(d1, wsB, TEST_USER.id, "member");
  projOther = await seedProject(d1, wsB, { name: "Other-Workspace Project" });
  await seedProjectMember(d1, projOther, TEST_USER.id, "admin");

  groupSelected = await seedTaskGroup(d1, projSelected, { name: "G-selected" });
  groupSibling = await seedTaskGroup(d1, projSibling, { name: "G-sibling" });
  groupOther = await seedTaskGroup(d1, projOther, { name: "G-other" });

  taskSelected = await seedTask(d1, projSelected, groupSelected);
  taskSibling = await seedTask(d1, projSibling, groupSibling);
  taskOther = await seedTask(d1, projOther, groupOther);
});

afterAll(async () => {
  await dispose();
});

function pat(overrides: Partial<ApiToken>): ApiToken {
  return fakePat({
    id: "tok_binding_test",
    workspaceId: wsA,
    name: "binding-test",
    scopes: JSON.stringify(["task:read", "task:write", "task:delete"]),
    ...overrides,
  });
}

const narrowToken = () =>
  pat({
    workspaceId: wsA,
    projectScope: "selected",
    projectIds: JSON.stringify([projSelected]),
  });

const workspaceAToken = () => pat({ workspaceId: wsA, projectScope: "all" });

function appWith(token: ApiToken | null) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER, { apiToken: token, requestId: "pat-binding-test" }));
  app.route("/", taskRoutes);
  app.route("/", taskGroupRoutes);
  return app;
}

async function readSubtaskTitle(id: string): Promise<string | null> {
  const row = await d1
    .prepare("SELECT title FROM subtask WHERE id = ?")
    .bind(id)
    .first<{ title: string }>();
  return row?.title ?? null;
}

async function readCommentBody(id: string): Promise<string | null> {
  const row = await d1
    .prepare("SELECT body FROM comment WHERE id = ?")
    .bind(id)
    .first<{ body: string }>();
  return row?.body ?? null;
}

async function readGroupName(id: string): Promise<string | null> {
  const row = await d1
    .prepare("SELECT name FROM task_group WHERE id = ?")
    .bind(id)
    .first<{ name: string }>();
  return row?.name ?? null;
}

describe("PAT project selection on by-id routes", () => {
  it("refuses to PATCH a subtask in a project outside the token's selected list", async () => {
    const subtaskId = await seedSubtask(d1, taskSibling, { title: "untouched" });

    const res = await appWith(narrowToken()).request(
      `/subtasks/${subtaskId}`,
      jsonRequest("PATCH", `/subtasks/${subtaskId}`, { title: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await res.json<{ error: string }>()).toMatchObject({ error: "Forbidden" });
    expect(await readSubtaskTitle(subtaskId)).toBe("untouched");
  });

  it("refuses to DELETE a subtask in a project outside the token's selected list", async () => {
    const subtaskId = await seedSubtask(d1, taskSibling, { title: "survivor" });

    const res = await appWith(narrowToken()).request(`/subtasks/${subtaskId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await readSubtaskTitle(subtaskId)).toBe("survivor");
  });

  it("refuses to PATCH a comment in a project outside the token's selected list", async () => {
    const commentId = await seedComment(d1, taskSibling, TEST_USER.id, {
      body: "original",
    });

    const res = await appWith(narrowToken()).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readCommentBody(commentId)).toBe("original");
  });

  it("refuses to DELETE a comment the token's own user authored in an unselected project", async () => {
    const commentId = await seedComment(d1, taskSibling, TEST_USER.id, {
      body: "survivor",
    });

    const res = await appWith(narrowToken()).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await readCommentBody(commentId)).toBe("survivor");
  });

  it("refuses to PATCH a task group in a project outside the token's selected list", async () => {
    const groupId = await seedTaskGroup(d1, projSibling, { name: "untouched" });

    const res = await appWith(narrowToken()).request(
      `/task-groups/${groupId}`,
      jsonRequest("PATCH", `/task-groups/${groupId}`, { name: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readGroupName(groupId)).toBe("untouched");
  });

  it("refuses to reorder a task group in a project outside the token's selected list", async () => {
    const groupId = await seedTaskGroup(d1, projSibling, { name: "fixed", position: "a5" });

    const res = await appWith(narrowToken()).request(
      `/task-groups/${groupId}/reorder`,
      jsonRequest("PATCH", `/task-groups/${groupId}/reorder`, { position: "zz" })
    );

    expect(res.status).toBe(403);
    const row = await d1
      .prepare("SELECT position FROM task_group WHERE id = ?")
      .bind(groupId)
      .first<{ position: string }>();
    expect(row?.position).toBe("a5");
  });

  it("refuses to DELETE a task group in a project outside the token's selected list", async () => {
    const groupId = await seedTaskGroup(d1, projSibling, { name: "survivor" });
    const target = await seedTaskGroup(d1, projSibling, { name: "target" });

    const res = await appWith(narrowToken()).request(
      `/task-groups/${groupId}?targetGroupId=${target}`,
      { method: "DELETE" }
    );

    expect(res.status).toBe(403);
    expect(await readGroupName(groupId)).toBe("survivor");
  });
});

describe("PAT workspace binding on by-id routes", () => {
  it("refuses a workspace-A token on a subtask in workspace B", async () => {
    const subtaskId = await seedSubtask(d1, taskOther, { title: "untouched" });

    const res = await appWith(workspaceAToken()).request(
      `/subtasks/${subtaskId}`,
      jsonRequest("PATCH", `/subtasks/${subtaskId}`, { title: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readSubtaskTitle(subtaskId)).toBe("untouched");
  });

  it("refuses a workspace-A token on a comment in workspace B", async () => {
    const commentId = await seedComment(d1, taskOther, TEST_USER.id, {
      body: "original",
    });

    const res = await appWith(workspaceAToken()).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readCommentBody(commentId)).toBe("original");
  });

  it("refuses a workspace-A token on a task group in workspace B", async () => {
    const groupId = await seedTaskGroup(d1, projOther, { name: "untouched" });

    const res = await appWith(workspaceAToken()).request(
      `/task-groups/${groupId}`,
      jsonRequest("PATCH", `/task-groups/${groupId}`, { name: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readGroupName(groupId)).toBe("untouched");
  });
});

describe("a correctly scoped PAT still works", () => {
  it("PATCHes a subtask inside the token's selected project", async () => {
    const subtaskId = await seedSubtask(d1, taskSelected, { title: "before" });

    const res = await appWith(narrowToken()).request(
      `/subtasks/${subtaskId}`,
      jsonRequest("PATCH", `/subtasks/${subtaskId}`, { title: "after" })
    );

    expect(res.status).toBe(200);
    expect(await readSubtaskTitle(subtaskId)).toBe("after");
  });

  it("PATCHes a comment inside the token's selected project", async () => {
    const commentId = await seedComment(d1, taskSelected, TEST_USER.id, {
      body: "before",
    });

    const res = await appWith(narrowToken()).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "after" })
    );

    expect(res.status).toBe(200);
    expect(await readCommentBody(commentId)).toBe("after");
  });

  it("PATCHes a task group inside the token's selected project", async () => {
    const groupId = await seedTaskGroup(d1, projSelected, { name: "before" });

    const res = await appWith(narrowToken()).request(
      `/task-groups/${groupId}`,
      jsonRequest("PATCH", `/task-groups/${groupId}`, { name: "after" })
    );

    expect(res.status).toBe(200);
    expect(await readGroupName(groupId)).toBe("after");
  });

  it("DELETEs a subtask inside the token's selected project", async () => {
    const subtaskId = await seedSubtask(d1, taskSelected, { title: "doomed" });

    const res = await appWith(narrowToken()).request(`/subtasks/${subtaskId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await readSubtaskTitle(subtaskId)).toBeNull();
  });
});

describe("cookie sessions are unaffected by the PAT binding policy", () => {
  it("PATCHes a subtask in a project no token was ever scoped to", async () => {
    const subtaskId = await seedSubtask(d1, taskSibling, { title: "before" });

    const res = await appWith(null).request(
      `/subtasks/${subtaskId}`,
      jsonRequest("PATCH", `/subtasks/${subtaskId}`, { title: "after" })
    );

    expect(res.status).toBe(200);
    expect(await readSubtaskTitle(subtaskId)).toBe("after");
  });

  it("PATCHes a comment in another workspace the human belongs to", async () => {
    const commentId = await seedComment(d1, taskOther, TEST_USER.id, {
      body: "before",
    });

    const res = await appWith(null).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "after" })
    );

    expect(res.status).toBe(200);
    expect(await readCommentBody(commentId)).toBe("after");
  });

  it("PATCHes and DELETEs a task group in another workspace the human belongs to", async () => {
    const groupId = await seedTaskGroup(d1, projOther, { name: "before" });

    const patchRes = await appWith(null).request(
      `/task-groups/${groupId}`,
      jsonRequest("PATCH", `/task-groups/${groupId}`, { name: "after" })
    );
    expect(patchRes.status).toBe(200);
    expect(await readGroupName(groupId)).toBe("after");

    const deleteRes = await appWith(null).request(
      `/task-groups/${groupId}?targetGroupId=${groupOther}`,
      { method: "DELETE" }
    );
    expect(deleteRes.status).toBe(200);
    expect(await readGroupName(groupId)).toBeNull();
  });

  it("DELETEs a comment the human authored, with no token in play", async () => {
    const commentId = await seedComment(d1, taskSibling, TEST_USER.id, {
      body: "doomed",
    });

    const res = await appWith(null).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await readCommentBody(commentId)).toBeNull();
  });
});

describe("DELETE /uploads/:id", () => {
  async function seedUpload(purpose: string): Promise<{ id: string; key: string }> {
    const id = crypto.randomUUID();
    const key = `${purpose}/${TEST_USER.id}/${id}.png`;
    await storage.put(key, "bytes");
    await d1
      .prepare(
        "INSERT INTO upload (id, userId, key, filename, mimeType, size, purpose, createdAt) VALUES (?, ?, ?, 'f.png', 'image/png', 5, ?, ?)"
      )
      .bind(id, TEST_USER.id, key, purpose, Math.floor(Date.now() / 1000))
      .run();
    return { id, key };
  }

  async function attachTo(taskId: string): Promise<string> {
    const { id } = await seedUpload("task-attachment");
    await d1
      .prepare("INSERT INTO task_attachment (id, taskId, uploadId, createdAt) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), taskId, id, Math.floor(Date.now() / 1000))
      .run();
    return id;
  }

  async function coverOf(table: "task" | "project", rowId: string): Promise<string> {
    const { id, key } = await seedUpload(`${table}-cover`);
    await d1.prepare(`UPDATE ${table} SET cover_image_key = ? WHERE id = ?`).bind(key, rowId).run();
    return id;
  }

  async function deleteAs(token: ApiToken | null, id: string) {
    const app = new Hono<AppEnv>();
    app.use("*", fakeAuth(d1, TEST_USER, { apiToken: token, env: { STORAGE: storage } }));
    app.route("/", uploadRoutes);
    const { status } = await app.request(`/uploads/${id}`, { method: "DELETE" });
    const row = await d1.prepare("SELECT id FROM upload WHERE id = ?").bind(id).first();
    return { status, kept: row !== null };
  }

  const uploadToken = () =>
    pat({
      projectScope: "selected",
      projectIds: JSON.stringify([projSelected]),
      scopes: JSON.stringify(["attachment:write"]),
    });
  const REFUSED = { status: 403, kept: true };
  const DELETED = { status: 200, kept: false };

  it.each([
    ["an attachment", () => attachTo(taskSibling), () => attachTo(taskSelected)],
    ["a task cover", () => coverOf("task", taskSibling), () => coverOf("task", taskSelected)],
    [
      "a project cover",
      () => coverOf("project", projSibling),
      () => coverOf("project", projSelected),
    ],
  ])("lets a token delete %s only in its own projects", async (_what, outside, inside) => {
    expect(await deleteAs(uploadToken(), await outside())).toEqual(REFUSED);
    expect(await deleteAs(uploadToken(), await inside())).toEqual(DELETED);
  });

  it("refuses a workspace-A token on an attachment in workspace B", async () => {
    const id = await attachTo(taskOther);
    expect(await deleteAs(uploadToken(), id)).toEqual(REFUSED);
  });

  it("lets any of the person's tokens delete their avatar", async () => {
    const { id } = await seedUpload("avatar");
    expect(await deleteAs(uploadToken(), id)).toEqual(DELETED);
  });

  it("refuses a token on a file no task or project holds any more, but not a session", async () => {
    const { id } = await seedUpload("task-attachment");
    expect(await deleteAs(uploadToken(), id)).toEqual(REFUSED);
    expect(await deleteAs(null, id)).toEqual(DELETED);
  });
});
