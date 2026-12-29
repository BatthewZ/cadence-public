/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiToken } from "../../../../db/schema";
import type { AppEnv } from "../../../env";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  jsonRequest,
  makeTestUser,
  seedComment,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../../test-utils";
import taskRoutes from "../tasks.routes";

const EX_WORKSPACE_USER = makeTestUser("ex-workspace-user-id", "Ex Workspace User");
const EX_PROJECT_USER = makeTestUser("ex-project-user-id", "Ex Project User");
const VIEWER_USER = makeTestUser("viewer-user-id", "Viewer User");

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let taskGroupId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  await seedUser(d1, EX_WORKSPACE_USER);
  await seedUser(d1, EX_PROJECT_USER);
  await seedUser(d1, VIEWER_USER);

  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);

  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");
  await seedWorkspaceMember(d1, workspaceId, EX_WORKSPACE_USER.id, "member");
  await seedWorkspaceMember(d1, workspaceId, EX_PROJECT_USER.id, "member");
  await seedWorkspaceMember(d1, workspaceId, VIEWER_USER.id, "member");

  await seedProjectMember(d1, projectId, TEST_USER_2.id, "member");
  await seedProjectMember(d1, projectId, EX_WORKSPACE_USER.id, "member");
  await seedProjectMember(d1, projectId, EX_PROJECT_USER.id, "member");
  await seedProjectMember(d1, projectId, VIEWER_USER.id, "viewer");

  taskGroupId = await seedTaskGroup(d1, projectId, { name: "To Do" });
});

afterAll(async () => {
  await dispose();
});

function routesAs(user: TestUserFixture, token: ApiToken | null = null) {
  return new Hono<AppEnv>()
    .use("*", fakeAuth(d1, user, { apiToken: token }))
    .route("/", taskRoutes);
}

function pat(overrides: Partial<ApiToken>): ApiToken {
  return fakePat({
    id: "tok_comment_authz",
    workspaceId,
    name: "comment-authz-test",
    scopes: JSON.stringify(["task:read", "task:write", "task:delete"]),
    ...overrides,
  });
}

async function commentExists(commentId: string): Promise<boolean> {
  const row = await d1
    .prepare("SELECT id FROM comment WHERE id = ?")
    .bind(commentId)
    .first<{ id: string }>();
  return row !== null;
}

async function readCommentBody(commentId: string): Promise<string | null> {
  const row = await d1
    .prepare("SELECT body FROM comment WHERE id = ?")
    .bind(commentId)
    .first<{ body: string }>();
  return row?.body ?? null;
}

async function readTaskUpdatedAt(taskId: string): Promise<number | null> {
  const row = await d1
    .prepare("SELECT updatedAt FROM task WHERE id = ?")
    .bind(taskId)
    .first<{ updatedAt: number }>();
  return row?.updatedAt ?? null;
}

const BACKDATED_UPDATED_AT_SEC = Math.floor(new Date("2020-01-01T00:00:00.000Z").getTime() / 1000);

async function seedTaskWithComment(authorId: string, label: string) {
  const taskId = await seedTask(d1, projectId, taskGroupId, { title: label });
  await d1
    .prepare("UPDATE task SET updatedAt = ? WHERE id = ?")
    .bind(BACKDATED_UPDATED_AT_SEC, taskId)
    .run();
  const commentId = await seedComment(d1, taskId, authorId, { body: label });
  return { taskId, commentId };
}

async function revokeWorkspaceMembership(userId: string) {
  await d1
    .prepare("DELETE FROM workspace_member WHERE workspaceId = ? AND userId = ?")
    .bind(workspaceId, userId)
    .run();
}

async function revokeProjectMembership(userId: string) {
  await d1
    .prepare("DELETE FROM project_member WHERE projectId = ? AND userId = ?")
    .bind(projectId, userId)
    .run();
}

describe("deleteComment authorization", () => {
  it("allows an author who still has project access to delete their own comment", async () => {
    const { commentId } = await seedTaskWithComment(TEST_USER_2.id, "member deletes own");

    const res = await routesAs(TEST_USER_2).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await commentExists(commentId)).toBe(false);
  });

  it("allows a project VIEWER to delete their own comment", async () => {
    const { commentId } = await seedTaskWithComment(VIEWER_USER.id, "viewer deletes own");

    const res = await routesAs(VIEWER_USER).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await commentExists(commentId)).toBe(false);
  });

  it("denies an author who has been removed from the workspace", async () => {
    const { taskId, commentId } = await seedTaskWithComment(
      EX_WORKSPACE_USER.id,
      "ex-workspace author"
    );
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    await revokeWorkspaceMembership(EX_WORKSPACE_USER.id);

    const res = await routesAs(EX_WORKSPACE_USER).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await commentExists(commentId)).toBe(true);
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });

  it("denies an author who has been removed from the project but is still in the workspace", async () => {
    const { taskId, commentId } = await seedTaskWithComment(
      EX_PROJECT_USER.id,
      "ex-project author"
    );
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    await revokeProjectMembership(EX_PROJECT_USER.id);

    const res = await routesAs(EX_PROJECT_USER).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await commentExists(commentId)).toBe(true);
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });

  it("allows a non-author project admin to delete someone else's comment", async () => {
    const { commentId } = await seedTaskWithComment(TEST_USER_2.id, "admin moderates");

    const res = await routesAs(TEST_USER).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await commentExists(commentId)).toBe(false);
  });

  it("denies a non-author project member deleting someone else's comment", async () => {
    const { taskId, commentId } = await seedTaskWithComment(TEST_USER.id, "member cannot moderate");
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    const res = await routesAs(TEST_USER_2).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(403);
    expect(await commentExists(commentId)).toBe(true);
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });
});

describe("deleteComment PAT workspace binding", () => {
  it("allows a token bound to the comment's own workspace", async () => {
    const { commentId } = await seedTaskWithComment(TEST_USER.id, "pat same workspace");

    const res = await routesAs(TEST_USER, pat({ workspaceId })).request(`/comments/${commentId}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    expect(await commentExists(commentId)).toBe(false);
  });

  it("refuses a token bound to a different workspace", async () => {
    const { taskId, commentId } = await seedTaskWithComment(TEST_USER.id, "pat other workspace");
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    const res = await routesAs(TEST_USER, pat({ workspaceId: "some-other-workspace-id" })).request(
      `/comments/${commentId}`,
      { method: "DELETE" }
    );

    expect(res.status).toBe(403);
    expect(await commentExists(commentId)).toBe(true);
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });
});

describe("updateComment authorization", () => {
  it("denies an author who has been removed from the workspace", async () => {
    const { taskId, commentId } = await seedTaskWithComment(
      EX_WORKSPACE_USER.id,
      "ex-workspace author patch"
    );
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    await revokeWorkspaceMembership(EX_WORKSPACE_USER.id);

    const res = await routesAs(EX_WORKSPACE_USER).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readCommentBody(commentId)).toBe("ex-workspace author patch");
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });

  it("denies an author who has been removed from the project", async () => {
    const { taskId, commentId } = await seedTaskWithComment(
      EX_PROJECT_USER.id,
      "ex-project author patch"
    );
    const updatedAtBefore = await readTaskUpdatedAt(taskId);

    await revokeProjectMembership(EX_PROJECT_USER.id);

    const res = await routesAs(EX_PROJECT_USER).request(
      `/comments/${commentId}`,
      jsonRequest("PATCH", `/comments/${commentId}`, { body: "hijacked" })
    );

    expect(res.status).toBe(403);
    expect(await readCommentBody(commentId)).toBe("ex-project author patch");
    expect(await readTaskUpdatedAt(taskId)).toBe(updatedAtBefore);
  });
});
