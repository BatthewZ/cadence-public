/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDb } from "../../../db";
import {
  createWorkspaceSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from "../../../shared/schemas/workspace";
import type { AppEnv } from "../../env";
import { resolveAccess } from "../../lib/access";
import {
  type ApiTokenStatus,
  CALENDAR_FEED_TOKEN_PREFIX,
  mintToken,
  TOKEN_PREFIX,
} from "../../lib/api-tokens";
import { authSessionMiddleware } from "../../middleware/auth";
import { requireAccess } from "../../middleware/authorize";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  fakeEnv,
  jsonRequest,
  makeTestUser,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedTeam,
  seedTeamMember,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../test-utils";
import routes from "../index";
import {
  createWorkspace,
  deleteWorkspace,
  getWorkspace,
  listMembers,
  listWorkspaces,
  removeMember,
  updateMemberRole,
  updateWorkspace,
} from "./workspaces.handlers";

let d1: D1Database;
let dispose: () => Promise<void>;

const OWNER = makeTestUser("gov-owner", "Gov Owner");
const ADMIN_A = makeTestUser("gov-admin-a", "Gov Admin A");
const ADMIN_B = makeTestUser("gov-admin-b", "Gov Admin B");
const PLAIN_MEMBER = makeTestUser("gov-member", "Gov Member");
const OUTSIDER = makeTestUser("gov-outsider", "Gov Outsider");
const BYSTANDER = makeTestUser("gov-bystander", "Gov Bystander");

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  for (const u of [OWNER, ADMIN_A, ADMIN_B, PLAIN_MEMBER, OUTSIDER, BYSTANDER]) {
    await seedUser(d1, u);
  }
});

afterAll(async () => {
  await dispose();
});

async function req(app: Hono<AppEnv>, input: string | Request): Promise<Response> {
  if (typeof input === "string") {
    return await app.request(input, undefined, {});
  }
  return await app.request(input, undefined, {});
}

describe("POST /workspaces — createWorkspace", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER));
    app.post("/workspaces", validateBody(createWorkspaceSchema), createWorkspace);
    return app;
  }

  it("creates a workspace and adds the creator as owner", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", {
        name: "My Workspace",
        slug: "my-workspace",
        description: "A test workspace",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{
      workspace: {
        id: string;
        name: string;
        slug: string;
        description: string | null;
        ownerId: string;
      };
    }>();
    expect(body.workspace.name).toBe("My Workspace");
    expect(body.workspace.slug).toBe("my-workspace");
    expect(body.workspace.description).toBe("A test workspace");
    expect(body.workspace.ownerId).toBe(TEST_USER.id);

    const memberRows = await d1
      .prepare("SELECT * FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(body.workspace.id, TEST_USER.id)
      .all();
    expect(memberRows.results.length).toBe(1);
    expect(memberRows.results[0].role).toBe("owner");
  });

  it("creates a workspace without optional description", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", {
        name: "No Desc",
        slug: "no-desc",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ workspace: { description: string | null } }>();
    expect(body.workspace.description).toBeNull();
  });

  it("answers 409 when the creator already has a workspace with that slug", async () => {
    await seedWorkspace(d1, TEST_USER.id, { slug: "taken-on-create" });

    const res = await req(
      createApp(),
      jsonRequest("POST", "/workspaces", { name: "Second", slug: "taken-on-create" })
    );

    expect(res.status).toBe(409);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("You already have a workspace with that URL");
  });

  it("answers 500, not 409, when creation breaks a constraint other than the slug", async () => {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, makeTestUser("never-seeded", "Never Seeded")));
    app.post("/workspaces", validateBody(createWorkspaceSchema), createWorkspace);

    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", { name: "Unique Goods", slug: "unique-goods" })
    );

    expect(res.status).toBe(500);
  });

  it("returns 400 when name is missing", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", {
        slug: "valid-slug",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "name")).toBe(true);
  });

  it("returns 400 when slug is missing", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", {
        name: "Valid Name",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "slug")).toBe(true);
  });

  it("returns 400 when slug has invalid characters", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("POST", "/workspaces", {
        name: "Valid Name",
        slug: "INVALID SLUG!",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "slug")).toBe(true);
  });

  it("returns 400 when body is empty", async () => {
    const app = createApp();
    const res = await req(app, jsonRequest("POST", "/workspaces", {}));

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });
});

describe("GET /workspaces — listWorkspaces", () => {
  function createApp(user: typeof TEST_USER | typeof TEST_USER_2 = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.get("/workspaces", listWorkspaces);
    return app;
  }

  it("returns workspaces the user is a member of", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "List WS",
      slug: "list-ws",
    });

    const app = createApp();
    const res = await req(app, "/workspaces");

    expect(res.status).toBe(200);
    const body = await res.json<{ workspaces: { id: string; name: string; role: string }[] }>();
    expect(Array.isArray(body.workspaces)).toBe(true);
    const found = body.workspaces.find((ws: { id: string }) => ws.id === wsId);
    expect(found).toBeDefined();
    expect(found!.name).toBe("List WS");
    expect(found!.role).toBe("owner");
  });

  it("does not return workspaces the user is not a member of", async () => {
    const privateWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Private WS",
      slug: "private-ws",
    });

    const app = createApp(TEST_USER_2);
    const res = await req(app, "/workspaces");

    expect(res.status).toBe(200);
    const body = await res.json<{ workspaces: { id: string }[] }>();
    const found = body.workspaces.find((ws: { id: string }) => ws.id === privateWsId);
    expect(found).toBeUndefined();
  });

  it("returns an empty list when user has no workspaces", async () => {
    const isolatedUserId = "isolated-user-id";
    await d1
      .prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(isolatedUserId, "Isolated", "isolated@example.com", 0, Date.now(), Date.now())
      .run();

    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, {
        id: isolatedUserId,
        name: "Isolated",
        email: "isolated@example.com",
        emailVerified: false,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    );
    app.get("/workspaces", listWorkspaces);

    const res = await req(app, "/workspaces");

    expect(res.status).toBe(200);
    const body = await res.json<{ workspaces: unknown[] }>();
    expect(body.workspaces).toEqual([]);
  });
});

describe("GET /workspaces/:workspaceId — getWorkspace", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-get", role: "owner" } })
    );
    app.get("/workspaces/:workspaceId", getWorkspace);
    return app;
  }

  it("returns workspace details with member count", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Get WS",
      slug: "get-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await req(app, `/workspaces/${wsId}`);

    expect(res.status).toBe(200);
    const body = await res.json<{ workspace: { id: string; name: string; memberCount: number } }>();
    expect(body.workspace.id).toBe(wsId);
    expect(body.workspace.name).toBe("Get WS");
    expect(body.workspace.memberCount).toBe(2);
  });

  it("returns 404 for a nonexistent workspace", async () => {
    const app = createApp();
    const res = await req(app, "/workspaces/nonexistent-id");

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Workspace not found");
  });
});

describe("PATCH /workspaces/:workspaceId — updateWorkspace", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-update", role: "owner" } })
    );
    app.patch("/workspaces/:workspaceId", validateBody(updateWorkspaceSchema), updateWorkspace);
    return app;
  }

  it("updates workspace name", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Old Name",
      slug: "old-name",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}`, {
        name: "New Name",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ workspace: { name: string } }>();
    expect(body.workspace.name).toBe("New Name");
  });

  it("updates workspace description", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Desc WS",
      slug: "desc-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}`, {
        description: "Updated description",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ workspace: { description: string | null } }>();
    expect(body.workspace.description).toBe("Updated description");
  });

  it("updates workspace slug", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Slug Update WS",
      slug: "slug-update-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}`, {
        slug: "new-slug",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ workspace: { slug: string } }>();
    expect(body.workspace.slug).toBe("new-slug");
  });

  it("answers 409 and keeps the old slug when renaming to a slug the owner already uses", async () => {
    await seedWorkspace(d1, TEST_USER.id, { slug: "taken-on-rename" });
    const wsId = await seedWorkspace(d1, TEST_USER.id, { slug: "rename-me" });

    const res = await req(
      createApp(),
      jsonRequest("PATCH", `/workspaces/${wsId}`, { slug: "taken-on-rename" })
    );

    expect(res.status).toBe(409);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("You already have a workspace with that URL");
    const stored = await d1
      .prepare("SELECT slug FROM workspace WHERE id = ?")
      .bind(wsId)
      .first<{ slug: string }>();
    expect(stored?.slug).toBe("rename-me");
  });

  it("answers 500, not 409, when an update breaks a constraint other than the slug", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, { slug: "refused-update" });
    await d1
      .prepare(
        "CREATE TRIGGER refuse_workspace_update BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT, 'CHECK constraint failed: workspace'); END"
      )
      .run();

    try {
      const res = await req(
        createApp(),
        jsonRequest("PATCH", `/workspaces/${wsId}`, { name: "Unique Goods" })
      );

      expect(res.status).toBe(500);
    } finally {
      await d1.prepare("DROP TRIGGER refuse_workspace_update").run();
    }
  });

  it("returns 404 for a nonexistent workspace", async () => {
    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", "/workspaces/nonexistent-id", {
        name: "Doesn't matter",
      })
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Workspace not found");
  });

  it("returns 400 for invalid slug format", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Bad Slug WS",
      slug: "bad-slug-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}`, {
        slug: "INVALID SLUG!!",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "slug")).toBe(true);
  });

  it("returns 400 when name is empty string", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Empty Name WS",
      slug: "empty-name-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}`, {
        name: "",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "name")).toBe(true);
  });
});

describe("DELETE /workspaces/:workspaceId — deleteWorkspace", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-delete", role: "owner" } })
    );
    app.delete("/workspaces/:workspaceId", deleteWorkspace);
    return app;
  }

  it("deletes a workspace", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Delete Me",
      slug: "delete-me",
    });

    const app = createApp();
    const res = await req(app, jsonRequest("DELETE", `/workspaces/${wsId}`));

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const row = await d1.prepare("SELECT * FROM workspace WHERE id = ?").bind(wsId).first();
    expect(row).toBeNull();
  });

  it("deletes a populated workspace and every row beneath it", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Populated Delete",
      slug: "populated-delete",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "member");

    const projId = await seedProject(d1, wsId, { name: "Doomed Project" });
    await seedProjectMember(d1, projId, TEST_USER.id, "admin");
    await seedProjectMember(d1, projId, TEST_USER_2.id, "member");

    const groupId = await seedTaskGroup(d1, projId, { name: "To Do" });
    const taskId = await seedTask(d1, projId, groupId, { title: "Doomed Task" });

    const otherProjId = await seedProject(d1, wsId, { name: "Doomed Project 2" });
    const otherGroupId = await seedTaskGroup(d1, otherProjId, { name: "Backlog" });
    await seedTask(d1, otherProjId, otherGroupId, { title: "Doomed Task 2" });

    const app = createApp();
    const res = await req(app, jsonRequest("DELETE", `/workspaces/${wsId}`));

    expect(res.status).toBe(200);
    expect((await res.json<{ ok: boolean }>()).ok).toBe(true);

    async function countRows(sql: string, ...binds: string[]): Promise<number> {
      const row = await d1
        .prepare(sql)
        .bind(...binds)
        .first<{ n: number }>();
      return row!.n;
    }

    expect(await countRows("SELECT COUNT(*) AS n FROM workspace WHERE id = ?", wsId)).toBe(0);
    expect(
      await countRows("SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ?", wsId)
    ).toBe(0);
    expect(await countRows("SELECT COUNT(*) AS n FROM project WHERE workspaceId = ?", wsId)).toBe(
      0
    );
    expect(
      await countRows(
        "SELECT COUNT(*) AS n FROM task_group WHERE projectId IN (?, ?)",
        projId,
        otherProjId
      )
    ).toBe(0);
    expect(
      await countRows(
        "SELECT COUNT(*) AS n FROM task WHERE projectId IN (?, ?)",
        projId,
        otherProjId
      )
    ).toBe(0);
    expect(
      await countRows(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId IN (?, ?)",
        projId,
        otherProjId
      )
    ).toBe(0);
    expect(await countRows("SELECT COUNT(*) AS n FROM task WHERE id = ?", taskId)).toBe(0);
  });

  it("returns 200 even for nonexistent workspace (idempotent delete)", async () => {
    const app = createApp();
    const res = await req(app, jsonRequest("DELETE", "/workspaces/nonexistent-id"));

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);
  });
});

describe("GET /workspaces/:workspaceId/members — listMembers", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-list", role: "owner" } })
    );
    app.get("/workspaces/:workspaceId/members", listMembers);
    return app;
  }

  it("returns all members of the workspace with user details", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Members WS",
      slug: "members-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await req(app, `/workspaces/${wsId}/members`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      members: { userId: string; role: string; user: { name: string; email: string } }[];
    }>();
    expect(body.members.length).toBe(2);

    const owner = body.members.find((m: { userId: string }) => m.userId === TEST_USER.id);
    expect(owner).toBeDefined();
    expect(owner!.role).toBe("owner");
    expect(owner!.user.name).toBe(TEST_USER.name);
    expect(owner!.user.email).toBe(TEST_USER.email);

    const member = body.members.find((m: { userId: string }) => m.userId === TEST_USER_2.id);
    expect(member).toBeDefined();
    expect(member!.role).toBe("member");
    expect(member!.user.name).toBe(TEST_USER_2.name);
  });

  it("returns an empty array for a workspace with no members", async () => {
    const wsId = crypto.randomUUID();
    await d1
      .prepare(
        "INSERT INTO workspace (id, name, slug, ownerId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(wsId, "Empty Members WS", "empty-members-ws", TEST_USER.id, Date.now(), Date.now())
      .run();

    const app = createApp();
    const res = await req(app, `/workspaces/${wsId}/members`);

    expect(res.status).toBe(200);
    const body = await res.json<{ members: unknown[] }>();
    expect(body.members).toEqual([]);
  });
});

describe("PATCH /workspaces/:workspaceId/members/:userId — updateMemberRole", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-role", role: "owner" } })
    );
    app.patch(
      "/workspaces/:workspaceId/members/:userId",
      validateBody(updateMemberRoleSchema),
      updateMemberRole
    );
    return app;
  }

  it("changes a member's role from member to admin", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Role Change WS",
      slug: "role-change-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/${TEST_USER_2.id}`, {
        role: "admin",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ member: { role: string; userId: string } }>();
    expect(body.member.role).toBe("admin");
    expect(body.member.userId).toBe(TEST_USER_2.id);
  });

  it("changes a member's role from admin to member", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Admin Demote WS",
      slug: "admin-demote-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "admin");

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/${TEST_USER_2.id}`, {
        role: "member",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ member: { role: string } }>();
    expect(body.member.role).toBe("member");
  });

  it("returns 403 when trying to change the owner's role", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Owner Role WS",
      slug: "owner-role-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/${TEST_USER.id}`, {
        role: "admin",
      })
    );

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Cannot change the owner's role");
  });

  it("returns 404 when the target user is not a member", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Not Member WS",
      slug: "not-member-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/nonexistent-user-id`, {
        role: "admin",
      })
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Member not found");
  });

  it("returns 400 for an invalid role value", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Bad Role WS",
      slug: "bad-role-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/${TEST_USER_2.id}`, {
        role: "superadmin",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: { path: string }[] }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d: { path: string }) => d.path === "role")).toBe(true);
  });

  it("returns 400 when role is missing", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Missing Role WS",
      slug: "missing-role-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("PATCH", `/workspaces/${wsId}/members/${TEST_USER_2.id}`, {})
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });
});

describe("DELETE /workspaces/:workspaceId/members/:userId — removeMember", () => {
  function createApp(user: typeof TEST_USER | typeof TEST_USER_2 = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.delete("/workspaces/:workspaceId/members/:userId", removeMember);
    return app;
  }

  it("removes a member from the workspace", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Remove Member WS",
      slug: "remove-member-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("DELETE", `/workspaces/${wsId}/members/${TEST_USER_2.id}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const row = await d1
      .prepare("SELECT * FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first();
    expect(row).toBeNull();
  });

  it("returns 403 when an admin tries to remove the workspace owner", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Cannot Remove Owner WS",
      slug: "cannot-remove-owner-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "admin");

    const app = createApp(TEST_USER_2);
    const res = await req(
      app,
      jsonRequest("DELETE", `/workspaces/${wsId}/members/${TEST_USER.id}`)
    );

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Cannot remove the workspace owner");

    const ownerRow = await d1
      .prepare("SELECT * FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER.id)
      .first();
    expect(ownerRow).not.toBeNull();
  });

  it("tells an owner removing themselves it is self-removal, not owner protection", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Owner Self Remove WS",
      slug: "owner-self-remove-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("DELETE", `/workspaces/${wsId}/members/${TEST_USER.id}`)
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Cannot remove yourself from the workspace");

    const ownerRow = await d1
      .prepare("SELECT * FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER.id)
      .first();
    expect(ownerRow).not.toBeNull();
  });

  it("returns 400 when trying to remove yourself", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Self Remove WS",
      slug: "self-remove-ws",
    });
    await seedWorkspaceMember(d1, wsId, TEST_USER_2.id, "admin");

    const app = createApp(TEST_USER_2);
    const res = await req(
      app,
      jsonRequest("DELETE", `/workspaces/${wsId}/members/${TEST_USER_2.id}`)
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Cannot remove yourself from the workspace");
  });

  it("returns 404 when the target user is not a member", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Not Found Remove WS",
      slug: "not-found-remove-ws",
    });

    const app = createApp();
    const res = await req(
      app,
      jsonRequest("DELETE", `/workspaces/${wsId}/members/nonexistent-user-id`)
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Member not found");
  });
});

describe("DELETE /workspaces/:workspaceId/members/:userId — revokes downstream access", () => {
  function removeApp(actor: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, actor));
    app.delete("/workspaces/:workspaceId/members/:userId", removeMember);
    return app;
  }

  function guardedProjectApp(actor: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, actor));
    app.get("/projects/:projectId", requireAccess("project"), (c) => c.json({ ok: true }));
    return app;
  }

  async function seedCollaborator(name: string) {
    const workspaceId = await seedWorkspace(d1, OWNER.id, { name });
    const projectId = await seedProject(d1, workspaceId, { name: `${name} Project` });
    const taskGroupId = await seedTaskGroup(d1, projectId);
    const taskId = await seedTask(d1, projectId, taskGroupId);
    const teamId = await seedTeam(d1, workspaceId, { name: `${name} Team` });

    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");
    await seedProjectMember(d1, projectId, PLAIN_MEMBER.id, "member");
    await seedTeamMember(d1, teamId, PLAIN_MEMBER.id);

    return { workspaceId, projectId, taskId, teamId };
  }

  async function countRow(sql: string, ...binds: string[]): Promise<number> {
    const row = await d1
      .prepare(sql)
      .bind(...binds)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  it("leaves the removed member with no project access, no task access and no team membership", async () => {
    const { workspaceId, projectId, taskId, teamId } = await seedCollaborator("Offboarding WS");
    const db = createDb(d1);

    expect(await resolveAccess(db, "project", projectId, PLAIN_MEMBER.id)).toMatchObject({
      access: { role: "member" },
    });
    const beforeRoute = await guardedProjectApp(PLAIN_MEMBER).request(
      `/projects/${projectId}`,
      undefined,
      {}
    );
    expect(beforeRoute.status).toBe(200);

    const res = await req(
      removeApp(OWNER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(res.status).toBe(200);

    expect(await resolveAccess(db, "project", projectId, PLAIN_MEMBER.id)).toEqual({
      found: true,
      access: null,
    });
    expect(await resolveAccess(db, "task", taskId, PLAIN_MEMBER.id)).toEqual({
      found: true,
      access: null,
    });

    const afterRoute = await guardedProjectApp(PLAIN_MEMBER).request(
      `/projects/${projectId}`,
      undefined,
      {}
    );
    expect(afterRoute.status).toBe(403);

    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId = ? AND userId = ?",
        projectId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        teamId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?",
        workspaceId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
  });

  it("does not touch the same user's memberships in other workspaces", async () => {
    const removed = await seedCollaborator("Blast Radius WS A");
    const kept = await seedCollaborator("Blast Radius WS B");
    const db = createDb(d1);

    const res = await req(
      removeApp(OWNER),
      jsonRequest("DELETE", `/workspaces/${removed.workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(res.status).toBe(200);

    expect(await resolveAccess(db, "project", removed.projectId, PLAIN_MEMBER.id)).toEqual({
      found: true,
      access: null,
    });

    expect(await resolveAccess(db, "project", kept.projectId, PLAIN_MEMBER.id)).toMatchObject({
      access: { role: "member" },
    });
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        kept.teamId,
        PLAIN_MEMBER.id
      )
    ).toBe(1);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?",
        kept.workspaceId,
        PLAIN_MEMBER.id
      )
    ).toBe(1);
  });

  it("removes a member cleanly from a workspace that has no projects or teams", async () => {
    const workspaceId = await seedWorkspace(d1, OWNER.id, { name: "Bare WS" });
    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");

    const res = await req(
      removeApp(OWNER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );

    expect(res.status).toBe(200);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?",
        workspaceId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
  });

  it("leaves a bystander on the same project and team untouched", async () => {
    const { workspaceId, projectId, teamId } = await seedCollaborator("Bystander WS");
    await seedWorkspaceMember(d1, workspaceId, BYSTANDER.id, "member");
    await seedProjectMember(d1, projectId, BYSTANDER.id, "member");
    await seedTeamMember(d1, teamId, BYSTANDER.id);
    const db = createDb(d1);

    expect(await resolveAccess(db, "project", projectId, BYSTANDER.id)).toMatchObject({
      access: { role: "member" },
    });

    const res = await req(
      removeApp(OWNER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(res.status).toBe(200);

    expect(await resolveAccess(db, "project", projectId, PLAIN_MEMBER.id)).toEqual({
      found: true,
      access: null,
    });

    expect(await resolveAccess(db, "project", projectId, BYSTANDER.id)).toMatchObject({
      access: { role: "member" },
    });

    const guarded = await guardedProjectApp(BYSTANDER).request(
      `/projects/${projectId}`,
      undefined,
      {}
    );
    expect(guarded.status).toBe(200);

    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId = ? AND userId = ?",
        projectId,
        BYSTANDER.id
      )
    ).toBe(1);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        teamId,
        BYSTANDER.id
      )
    ).toBe(1);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?",
        workspaceId,
        BYSTANDER.id
      )
    ).toBe(1);
  });
});

async function seedApiToken(
  workspaceId: string,
  userId: string,
  lifecycle: { revokedAt?: number; revokeAt?: number; expiresAt?: number } = {}
): Promise<{ id: string; plaintext: string }> {
  const { plaintext, hash } = await mintToken(TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
  const id = crypto.randomUUID();
  await d1
    .prepare(
      `INSERT INTO api_token
         (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, revokedAt, revokeAt, expiresAt, createdAt)
       VALUES (?, ?, ?, 'CI', ?, ?, '["read:*"]', 'all', ?, ?, ?, 1750000000)`
    )
    .bind(
      id,
      userId,
      workspaceId,
      hash,
      plaintext.slice(0, 12),
      lifecycle.revokedAt ?? null,
      lifecycle.revokeAt ?? null,
      lifecycle.expiresAt ?? null
    )
    .run();
  return { id, plaintext };
}

async function seedFeedToken(workspaceId: string, userId: string): Promise<string> {
  const { plaintext, hash } = await mintToken(CALENDAR_FEED_TOKEN_PREFIX, TEST_TOKEN_HASH_PEPPER);
  await d1
    .prepare(
      "INSERT INTO calendar_feed_token (id, userId, workspaceId, tokenHash, createdAt) VALUES (?, ?, ?, ?, 1750000000)"
    )
    .bind(crypto.randomUUID(), userId, workspaceId, hash)
    .run();
  return plaintext;
}

async function storedRevokedAt(tokenId: string): Promise<number | null> {
  const row = await d1
    .prepare("SELECT revokedAt FROM api_token WHERE id = ?")
    .bind(tokenId)
    .first<{ revokedAt: number | null }>();
  if (!row) throw new Error(`api_token ${tokenId} is gone`);
  return row.revokedAt;
}

function signedInApi(user: TestUserFixture) {
  const app = new Hono<AppEnv>();
  app.use("/*", fakeAuth(d1, user));
  app.route("/", routes);
  return app;
}

function credentialApi() {
  const app = new Hono<AppEnv>();
  app.use("/*", fakeEnv(d1));
  app.use("/*", authSessionMiddleware);
  app.route("/", routes);
  return app;
}

async function tokenRequestStatus(workspaceId: string, plaintext: string): Promise<number> {
  const res = await req(
    credentialApi(),
    new Request(`http://localhost/workspaces/${workspaceId}`, {
      headers: { Authorization: `Bearer ${plaintext}` },
    })
  );
  return res.status;
}

async function feedRequestStatus(plaintext: string): Promise<number> {
  const res = await req(credentialApi(), `/calendar/feed/${plaintext}.ics`);
  return res.status;
}

describe("DELETE /workspaces/:workspaceId/members/:userId — ends the member's credentials", () => {
  async function removePlainMember(workspaceId: string) {
    const res = await req(
      signedInApi(OWNER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  }

  async function seedWorkspaceWithMember(name: string) {
    const workspaceId = await seedWorkspace(d1, OWNER.id, { name });
    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");
    return workspaceId;
  }

  it("keeps the old token and feed address refused after the person is invited back", async () => {
    const workspaceId = await seedWorkspaceWithMember("Credentials Return WS");
    const token = await seedApiToken(workspaceId, PLAIN_MEMBER.id);
    const feed = await seedFeedToken(workspaceId, PLAIN_MEMBER.id);
    expect(await tokenRequestStatus(workspaceId, token.plaintext)).toBe(200);
    expect(await feedRequestStatus(feed)).toBe(200);

    await removePlainMember(workspaceId);
    expect(await tokenRequestStatus(workspaceId, token.plaintext)).toBe(401);
    expect(await feedRequestStatus(feed)).toBe(404);

    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");
    expect(await tokenRequestStatus(workspaceId, token.plaintext)).toBe(401);
    expect(await feedRequestStatus(feed)).toBe(404);

    const reissuedToken = await seedApiToken(workspaceId, PLAIN_MEMBER.id);
    const reissuedFeed = await seedFeedToken(workspaceId, PLAIN_MEMBER.id);
    expect(await tokenRequestStatus(workspaceId, reissuedToken.plaintext)).toBe(200);
    expect(await feedRequestStatus(reissuedFeed)).toBe(200);
  });

  it("shows admins every one of 60 tokens as revoked, whatever state each was in", async () => {
    const workspaceId = await seedWorkspaceWithMember("Credentials Listing WS");
    const nowSeconds = Math.floor(Date.now() / 1000);
    const lifecycles = [{}, { revokeAt: nowSeconds + 86_400 }, { expiresAt: nowSeconds - 86_400 }];
    const seeded = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        seedApiToken(workspaceId, PLAIN_MEMBER.id, lifecycles[i % lifecycles.length])
      )
    );

    await removePlainMember(workspaceId);

    const res = await req(
      signedInApi(OWNER),
      `/workspaces/${workspaceId}/api-tokens?includeRevoked=true`
    );
    expect(res.status).toBe(200);
    const { tokens } = await res.json<{
      tokens: { id: string; status: ApiTokenStatus; revokedAt: string | null }[];
    }>();
    expect(tokens.map((token) => token.id).sort()).toEqual(seeded.map((token) => token.id).sort());
    expect(new Set(tokens.map((token) => token.status))).toEqual(new Set(["revoked"]));
    expect(tokens.filter((token) => token.revokedAt === null)).toEqual([]);
  });

  it("keeps the original revokedAt of a token that was already revoked", async () => {
    const workspaceId = await seedWorkspaceWithMember("Credentials History WS");
    const token = await seedApiToken(workspaceId, PLAIN_MEMBER.id, { revokedAt: 1_760_000_000 });

    await removePlainMember(workspaceId);

    expect(await storedRevokedAt(token.id)).toBe(1_760_000_000);
  });

  it("leaves their credentials for other workspaces, and everyone else's here, working", async () => {
    const workspaceId = await seedWorkspaceWithMember("Credentials Scope WS A");
    const otherWorkspaceId = await seedWorkspaceWithMember("Credentials Scope WS B");
    await seedWorkspaceMember(d1, workspaceId, BYSTANDER.id, "member");
    const elsewhere = await seedApiToken(otherWorkspaceId, PLAIN_MEMBER.id);
    const elsewhereFeed = await seedFeedToken(otherWorkspaceId, PLAIN_MEMBER.id);
    const bystanders = await seedApiToken(workspaceId, BYSTANDER.id);
    const bystandersFeed = await seedFeedToken(workspaceId, BYSTANDER.id);

    await removePlainMember(workspaceId);

    expect(await tokenRequestStatus(otherWorkspaceId, elsewhere.plaintext)).toBe(200);
    expect(await feedRequestStatus(elsewhereFeed)).toBe(200);
    expect(await tokenRequestStatus(workspaceId, bystanders.plaintext)).toBe(200);
    expect(await feedRequestStatus(bystandersFeed)).toBe(200);
  });
});

describe("member governance — actor must outrank target", () => {
  function govApp(actor: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, actor));
    app.patch(
      "/workspaces/:workspaceId/members/:userId",
      validateBody(updateMemberRoleSchema),
      updateMemberRole
    );
    app.delete("/workspaces/:workspaceId/members/:userId", removeMember);
    return app;
  }

  async function seedGovWorkspace(name: string): Promise<string> {
    const workspaceId = await seedWorkspace(d1, OWNER.id, { name });
    await seedWorkspaceMember(d1, workspaceId, ADMIN_A.id, "admin");
    await seedWorkspaceMember(d1, workspaceId, ADMIN_B.id, "admin");
    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");
    return workspaceId;
  }

  async function storedRole(workspaceId: string, userId: string): Promise<string | null> {
    const row = await d1
      .prepare("SELECT role FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(workspaceId, userId)
      .first<{ role: string }>();
    return row?.role ?? null;
  }

  it("rejects an admin demoting a peer admin", async () => {
    const workspaceId = await seedGovWorkspace("Peer Demote WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${ADMIN_B.id}`, {
        role: "member",
      })
    );

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Only the workspace owner can change an admin's role");
    expect(await storedRole(workspaceId, ADMIN_B.id)).toBe("admin");
  });

  it("rejects an admin removing a peer admin", async () => {
    const workspaceId = await seedGovWorkspace("Peer Remove WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${ADMIN_B.id}`)
    );

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Only the workspace owner can remove an admin");
    expect(await storedRole(workspaceId, ADMIN_B.id)).toBe("admin");
  });

  it("rejects an admin changing their own role", async () => {
    const workspaceId = await seedGovWorkspace("Self Role WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${ADMIN_A.id}`, {
        role: "member",
      })
    );

    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe(
      "Only the workspace owner can change an admin's role"
    );
    expect(await storedRole(workspaceId, ADMIN_A.id)).toBe("admin");
  });

  it("rejects an admin promoting a plain member to admin", async () => {
    const workspaceId = await seedGovWorkspace("Admin Cannot Mint Admin WS");

    const promote = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`, {
        role: "admin",
      })
    );

    expect(promote.status).toBe(403);
    expect((await promote.json<{ error: string }>()).error).toBe(
      "Only the workspace owner can grant the admin role"
    );
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("member");

    const removeStillAllowed = await req(
      govApp(ADMIN_A),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(removeStillAllowed.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBeNull();
  });

  it("tells an admin submitting the unchanged role on a peer admin the rule that actually binds them", async () => {
    const workspaceId = await seedGovWorkspace("Peer Admin Message WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${ADMIN_B.id}`, {
        role: "admin",
      })
    );

    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe(
      "Only the workspace owner can change an admin's role"
    );
    expect(await storedRole(workspaceId, ADMIN_B.id)).toBe("admin");
  });

  it("lets the owner promote a plain member to admin", async () => {
    const workspaceId = await seedGovWorkspace("Owner Mints Admin WS");

    const promote = await req(
      govApp(OWNER),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`, {
        role: "admin",
      })
    );

    expect(promote.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("admin");

    const removeNowPeer = await req(
      govApp(ADMIN_A),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(removeNowPeer.status).toBe(403);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("admin");
  });

  it("still lets an admin write the member role onto a plain member", async () => {
    const workspaceId = await seedGovWorkspace("Admin Writes Member Role WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`, {
        role: "member",
      })
    );

    expect(res.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("member");
  });

  it("lets an admin remove a plain member", async () => {
    const workspaceId = await seedGovWorkspace("Admin Removes Member WS");

    const res = await req(
      govApp(ADMIN_A),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );

    expect(res.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBeNull();
  });

  it("keeps every owner power intact: demote an admin, remove an admin, remove a member", async () => {
    const workspaceId = await seedGovWorkspace("Owner Powers WS");
    const owner = govApp(OWNER);

    const demote = await req(
      owner,
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${ADMIN_A.id}`, {
        role: "member",
      })
    );
    expect(demote.status).toBe(200);
    expect(await storedRole(workspaceId, ADMIN_A.id)).toBe("member");

    const removeAdmin = await req(
      owner,
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${ADMIN_B.id}`)
    );
    expect(removeAdmin.status).toBe(200);
    expect(await storedRole(workspaceId, ADMIN_B.id)).toBeNull();

    const removeMemberRes = await req(
      owner,
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(removeMemberRes.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBeNull();
  });

  it("still refuses to demote or remove the sole owner", async () => {
    const workspaceId = await seedGovWorkspace("Owner Protection WS");

    const demote = await req(
      govApp(ADMIN_A),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${OWNER.id}`, {
        role: "member",
      })
    );
    expect(demote.status).toBe(403);
    expect((await demote.json<{ error: string }>()).error).toBe("Cannot change the owner's role");

    const remove = await req(
      govApp(ADMIN_A),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${OWNER.id}`)
    );
    expect(remove.status).toBe(403);
    expect((await remove.json<{ error: string }>()).error).toBe(
      "Cannot remove the workspace owner"
    );

    expect(await storedRole(workspaceId, OWNER.id)).toBe("owner");
  });

  it("fails closed for a caller who holds no membership in the workspace", async () => {
    const workspaceId = await seedGovWorkspace("No Membership Actor WS");

    const patch = await req(
      govApp(OUTSIDER),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`, {
        role: "admin",
      })
    );
    expect(patch.status).toBe(403);
    expect((await patch.json<{ error: string }>()).error).toBe("Forbidden");
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("member");

    const del = await req(
      govApp(OUTSIDER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );
    expect(del.status).toBe(403);
    expect((await del.json<{ error: string }>()).error).toBe("Forbidden");
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("member");
  });

  it("tells a non-member nothing about the roster, even when targeting the owner", async () => {
    const workspaceId = await seedGovWorkspace("Outsider Targets Owner WS");

    const patch = await req(
      govApp(OUTSIDER),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${OWNER.id}`, {
        role: "member",
      })
    );
    expect(patch.status).toBe(403);
    expect((await patch.json<{ error: string }>()).error).toBe("Forbidden");

    const del = await req(
      govApp(OUTSIDER),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${OWNER.id}`)
    );
    expect(del.status).toBe(403);
    expect((await del.json<{ error: string }>()).error).toBe("Forbidden");

    expect(await storedRole(workspaceId, OWNER.id)).toBe("owner");
  });
});

function racingD1(base: D1Database, interfere: () => Promise<void>): D1Database {
  let fired = false;

  async function fire(): Promise<void> {
    if (fired) return;
    fired = true;
    await interfere();
  }

  function wrapStatement(stmt: D1PreparedStatement): D1PreparedStatement {
    return new Proxy(stmt, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        const fn = (value as (...args: unknown[]) => unknown).bind(target);
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStatement(fn(...args) as D1PreparedStatement);
        }
        return async (...args: unknown[]) => {
          const result = await fn(...args);
          await fire();
          return result;
        };
      },
    });
  }

  return new Proxy(base, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const fn = (value as (...args: unknown[]) => unknown).bind(target);
      if (prop === "prepare" && !fired) {
        return (query: string) => wrapStatement(fn(query) as D1PreparedStatement);
      }
      return fn;
    },
  });
}

describe("member governance — a role change mid-request cannot be raced", () => {
  function racingApp(actor: TestUserFixture, interfere: () => Promise<void>) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, actor));
    app.use("/*", async (c, next) => {
      c.set("db", createDb(racingD1(d1, interfere)));
      await next();
    });
    app.patch(
      "/workspaces/:workspaceId/members/:userId",
      validateBody(updateMemberRoleSchema),
      updateMemberRole
    );
    app.delete("/workspaces/:workspaceId/members/:userId", removeMember);
    return app;
  }

  async function seedRaceWorkspace(name: string) {
    const workspaceId = await seedWorkspace(d1, OWNER.id, { name });
    const projectId = await seedProject(d1, workspaceId, { name: `${name} Project` });
    const teamId = await seedTeam(d1, workspaceId, { name: `${name} Team` });

    await seedWorkspaceMember(d1, workspaceId, ADMIN_A.id, "admin");
    await seedWorkspaceMember(d1, workspaceId, PLAIN_MEMBER.id, "member");
    await seedWorkspaceMember(d1, workspaceId, BYSTANDER.id, "member");
    await seedProjectMember(d1, projectId, PLAIN_MEMBER.id, "member");
    await seedProjectMember(d1, projectId, BYSTANDER.id, "member");
    await seedTeamMember(d1, teamId, PLAIN_MEMBER.id);
    await seedTeamMember(d1, teamId, BYSTANDER.id);

    await d1
      .prepare("UPDATE workspace SET updatedAt = 1750000000 WHERE id = ?")
      .bind(workspaceId)
      .run();

    return { workspaceId, projectId, teamId };
  }

  async function storedUpdatedAt(workspaceId: string): Promise<number | undefined> {
    const row = await d1
      .prepare("SELECT updatedAt FROM workspace WHERE id = ?")
      .bind(workspaceId)
      .first<{ updatedAt: number }>();
    return row?.updatedAt;
  }

  function promoteToAdmin(workspaceId: string, userId: string) {
    return async () => {
      await d1
        .prepare("UPDATE workspace_member SET role = 'admin' WHERE workspaceId = ? AND userId = ?")
        .bind(workspaceId, userId)
        .run();
    };
  }

  async function storedRole(workspaceId: string, userId: string): Promise<string | null> {
    const row = await d1
      .prepare("SELECT role FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(workspaceId, userId)
      .first<{ role: string }>();
    return row?.role ?? null;
  }

  async function countRow(sql: string, ...binds: string[]): Promise<number> {
    const row = await d1
      .prepare(sql)
      .bind(...binds)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  it("refuses a role change whose target was promoted after the rank check", async () => {
    const { workspaceId } = await seedRaceWorkspace("Race Role WS");

    const res = await req(
      racingApp(ADMIN_A, promoteToAdmin(workspaceId, PLAIN_MEMBER.id)),
      jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`, {
        role: "member",
      })
    );

    expect(res.status).toBe(409);
    expect(await storedUpdatedAt(workspaceId)).toBe(1_750_000_000);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("admin");
  });

  it("refuses a removal whose target was promoted after the rank check, and revokes nothing", async () => {
    const { workspaceId, projectId, teamId } = await seedRaceWorkspace("Race Remove WS");
    const token = await seedApiToken(workspaceId, PLAIN_MEMBER.id);
    const feed = await seedFeedToken(workspaceId, PLAIN_MEMBER.id);

    const res = await req(
      racingApp(ADMIN_A, promoteToAdmin(workspaceId, PLAIN_MEMBER.id)),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );

    expect(res.status).toBe(409);

    expect(await storedUpdatedAt(workspaceId)).toBe(1_750_000_000);
    expect(await storedRevokedAt(token.id)).toBeNull();
    expect(await tokenRequestStatus(workspaceId, token.plaintext)).toBe(200);
    expect(await feedRequestStatus(feed)).toBe(200);

    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBe("admin");
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId = ? AND userId = ?",
        projectId,
        PLAIN_MEMBER.id
      )
    ).toBe(1);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        teamId,
        PLAIN_MEMBER.id
      )
    ).toBe(1);

    expect(await storedRole(workspaceId, BYSTANDER.id)).toBe("member");
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId = ? AND userId = ?",
        projectId,
        BYSTANDER.id
      )
    ).toBe(1);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        teamId,
        BYSTANDER.id
      )
    ).toBe(1);
  });

  it("still completes normally when nothing interferes", async () => {
    const { workspaceId, projectId, teamId } = await seedRaceWorkspace("Race Control WS");
    const noInterference = async () => {};

    const res = await req(
      racingApp(ADMIN_A, noInterference),
      jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${PLAIN_MEMBER.id}`)
    );

    expect(res.status).toBe(200);
    expect(await storedRole(workspaceId, PLAIN_MEMBER.id)).toBeNull();
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM project_member WHERE projectId = ? AND userId = ?",
        projectId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
    expect(
      await countRow(
        "SELECT COUNT(*) AS n FROM team_member WHERE teamId = ? AND userId = ?",
        teamId,
        PLAIN_MEMBER.id
      )
    ).toBe(0);
  });
});
