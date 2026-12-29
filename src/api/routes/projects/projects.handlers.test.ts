/// <reference types="@cloudflare/workers-types" />
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb } from "../../../db";
import { generateNKeysBetween } from "../../../shared/lib/fractional-index";
import {
  addProjectMemberSchema,
  createProjectSchema,
  duplicateProjectSchema,
  updateProjectMemberRoleSchema,
  updateProjectSchema,
} from "../../../shared/schemas/project";
import type {
  StoredUnsplashCoverPayload,
  UnsplashCoverPayload,
} from "../../../shared/schemas/unsplash";
import { unsplashCoverPayloadSchema } from "../../../shared/schemas/unsplash";
import type { AppEnv } from "../../env";
import { requireAccess } from "../../middleware/authorize";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  createTestD1WithR2,
  fakeAuth,
  fakeCoverPngFile,
  installFetchSpy,
  jsonRequest,
  makeTestUser,
  sampleUnsplashPayload,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../test-utils";
import {
  addMember,
  applyProjectUnsplashCover,
  createProject,
  deleteProject,
  deleteProjectCover,
  duplicateProject,
  getProject,
  listMembers,
  listProjects,
  removeMember,
  updateMemberRole,
  updateProject,
  uploadProjectCover,
} from "./projects.handlers";
import projectRoutes from "./projects.routes";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;

const FOREIGN_WORKSPACE_USER = makeTestUser("foreign-workspace-user-id", "Foreign Tenant User");
const FOREIGN_WORKSPACE_USER_ID = FOREIGN_WORKSPACE_USER.id;
let foreignWorkspaceId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

  await seedUser(d1, FOREIGN_WORKSPACE_USER);
  foreignWorkspaceId = await seedWorkspace(d1, FOREIGN_WORKSPACE_USER_ID, {
    name: "Foreign Tenant Workspace",
    slug: "foreign-tenant-workspace",
  });
});

afterAll(async () => {
  await dispose();
});

describe("createProject", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.post(
      "/workspaces/:workspaceId/projects",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-1", role: "owner" },
      }),
      validateBody(createProjectSchema),
      createProject
    );
    return app;
  }

  it("creates a project with default task groups and returns 201", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "My New Project",
        description: "A test project",
      })
    );

    expect(res.status).toBe(201);

    const body = await res.json<{
      project: { id: string; name: string; description: string | null; workspaceId: string };
    }>();
    expect(body.project.name).toBe("My New Project");
    expect(body.project.description).toBe("A test project");
    expect(body.project.workspaceId).toBe(workspaceId);

    const groups = await d1
      .prepare("SELECT * FROM task_group WHERE projectId = ? ORDER BY position")
      .bind(body.project.id)
      .all<{ name: string }>();
    expect(groups.results).toHaveLength(3);
    expect(groups.results.map((g) => g.name)).toEqual(["To Do", "In Progress", "Done"]);

    const members = await d1
      .prepare("SELECT * FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(body.project.id, TEST_USER.id)
      .all<{ role: string }>();
    expect(members.results).toHaveLength(1);
    expect(members.results[0].role).toBe("admin");
  });

  it("creates a project with only a name (no description)", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "Minimal Project",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { name: string; description: string | null } }>();
    expect(body.project.name).toBe("Minimal Project");
    expect(body.project.description).toBeNull();
  });

  it("returns 400 for validation errors (empty name)", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: Array<unknown> }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.length).toBeGreaterThan(0);
  });

  it("returns 400 when name exceeds max length", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "x".repeat(101),
      })
    );

    expect(res.status).toBe(400);
  });

  it("creates a project with status, budget, and theme", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "Full Options Project",
        status: "completed",
        budget: 50000,
        theme: "sunset",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{
      project: { name: string; status: string; budget: number; theme: string };
    }>();
    expect(body.project.status).toBe("completed");
    expect(body.project.budget).toBe(50000);
    expect(body.project.theme).toBe("sunset");
  });

  it("defaults status to active and budget/theme to null when not provided", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "Defaults Project",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{
      project: { status: string; budget: number | null; theme: string | null };
    }>();
    expect(body.project.status).toBe("active");
    expect(body.project.budget).toBeNull();
    expect(body.project.theme).toBeNull();
  });

  it("rejects invalid status value", async () => {
    const app = createApp();
    const res = await app.request(
      `/workspaces/${workspaceId}/projects`,
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, {
        name: "Bad Status",
        status: "invalid",
      })
    );

    expect(res.status).toBe(400);
  });
});

describe("listProjects", () => {
  let listWorkspaceId: string;

  beforeAll(async () => {
    listWorkspaceId = await seedWorkspace(d1, TEST_USER.id, {
      name: "List WS",
      slug: "list-ws",
    });
    await seedWorkspaceMember(d1, listWorkspaceId, TEST_USER_2.id, "member");

    const projA = await seedProject(d1, listWorkspaceId, {
      name: "Visible Project",
    });
    await seedProjectMember(d1, projA, TEST_USER_2.id, "member");
    await seedProject(d1, listWorkspaceId, { name: "Hidden Project" });
  });

  it("returns all projects for workspace owners", async () => {
    const app = new Hono<AppEnv>();
    app.get(
      "/workspaces/:workspaceId/projects",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-owner", role: "owner" },
      }),
      listProjects
    );

    const res = await app.request(
      `/workspaces/${listWorkspaceId}/projects`,
      jsonRequest("GET", `/workspaces/${listWorkspaceId}/projects`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ projects: Array<{ id: string }> }>();
    expect(body.projects.length).toBe(2);
  });

  it("returns only projects the member belongs to for non-elevated users", async () => {
    const app = new Hono<AppEnv>();
    app.get(
      "/workspaces/:workspaceId/projects",
      fakeAuth(d1, TEST_USER_2, {
        workspaceMembership: { id: "wm-member", role: "member" },
      }),
      listProjects
    );

    const res = await app.request(
      `/workspaces/${listWorkspaceId}/projects`,
      jsonRequest("GET", `/workspaces/${listWorkspaceId}/projects`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ projects: Array<{ name: string }> }>();
    expect(body.projects.length).toBe(1);
    expect(body.projects[0].name).toBe("Visible Project");
  });

  it("returns empty array when workspace has no projects", async () => {
    const emptyWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Empty WS",
      slug: "empty-ws",
    });

    const app = new Hono<AppEnv>();
    app.get(
      "/workspaces/:workspaceId/projects",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-empty", role: "owner" },
      }),
      listProjects
    );

    const res = await app.request(
      `/workspaces/${emptyWsId}/projects`,
      jsonRequest("GET", `/workspaces/${emptyWsId}/projects`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ projects: Array<unknown> }>();
    expect(body.projects).toEqual([]);
  });

  it("includes memberCount and taskGroupCount on each project", async () => {
    const app = new Hono<AppEnv>();
    app.get(
      "/workspaces/:workspaceId/projects",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-counts", role: "owner" },
      }),
      listProjects
    );

    const res = await app.request(
      `/workspaces/${listWorkspaceId}/projects`,
      jsonRequest("GET", `/workspaces/${listWorkspaceId}/projects`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      projects: Array<{ memberCount: number; taskGroupCount: number }>;
    }>();
    for (const p of body.projects) {
      expect(typeof p.memberCount).toBe("number");
      expect(typeof p.taskGroupCount).toBe("number");
    }
  });
});

describe("getProject", () => {
  let existingProjectId: string;

  beforeAll(async () => {
    existingProjectId = await seedProject(d1, workspaceId, {
      name: "Get Me",
    });
  });

  function createApp() {
    const app = new Hono<AppEnv>();
    app.get(
      "/projects/:projectId",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-get", role: "owner" },
      }),
      getProject
    );
    return app;
  }

  it("returns the project by id", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${existingProjectId}`,
      jsonRequest("GET", `/projects/${existingProjectId}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ project: { id: string; name: string } }>();
    expect(body.project.id).toBe(existingProjectId);
    expect(body.project.name).toBe("Get Me");
  });

  it("returns 404 for a nonexistent project", async () => {
    const app = createApp();
    const res = await app.request(
      "/projects/nonexistent-id",
      jsonRequest("GET", "/projects/nonexistent-id")
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Project not found");
  });
});

describe("updateProject", () => {
  let updateProjectId: string;

  beforeAll(async () => {
    updateProjectId = await seedProject(d1, workspaceId, {
      name: "Before Update",
    });
  });

  function createApp() {
    const app = new Hono<AppEnv>();
    app.patch(
      "/projects/:projectId",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-update", role: "owner" },
      }),
      validateBody(updateProjectSchema),
      updateProject
    );
    return app;
  }

  it("updates name, description, and status", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${updateProjectId}`,
      jsonRequest("PATCH", `/projects/${updateProjectId}`, {
        name: "After Update",
        description: "Updated desc",
        status: "archived",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      project: { name: string; description: string | null; status: string };
    }>();
    expect(body.project.name).toBe("After Update");
    expect(body.project.description).toBe("Updated desc");
    expect(body.project.status).toBe("archived");
  });

  it("writes every field the update schema permits", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "All Fields" });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}`,
      jsonRequest("PATCH", `/projects/${projId}`, {
        name: "All Fields Updated",
        description: "Every writable column",
        status: "completed",
        icon: "sparkles",
        coverImagePosition: 73,
        theme: "ocean",
        budget: 12345,
        autoAssignCreator: true,
      })
    );

    expect(res.status).toBe(200);

    const row = await d1
      .prepare(
        "SELECT name, description, status, icon, cover_image_position AS pos, theme, budget, auto_assign_creator AS auto FROM project WHERE id = ?"
      )
      .bind(projId)
      .first<Record<string, unknown>>();

    expect(row).toMatchObject({
      name: "All Fields Updated",
      description: "Every writable column",
      status: "completed",
      icon: "sparkles",
      pos: 73,
      theme: "ocean",
      budget: 12345,
      auto: 1,
    });

    expect(Object.keys(updateProjectSchema.shape).sort()).toEqual([
      "autoAssignCreator",
      "budget",
      "coverImagePosition",
      "description",
      "icon",
      "name",
      "status",
      "theme",
    ]);
  });

  it("allows partial updates (only name)", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${updateProjectId}`,
      jsonRequest("PATCH", `/projects/${updateProjectId}`, {
        name: "Renamed Again",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ project: { name: string; status: string } }>();
    expect(body.project.name).toBe("Renamed Again");
    expect(body.project.status).toBe("archived");
  });

  describe("coverImageKey is not writable via PATCH", () => {
    async function storedCoverKey(projectIdParam: string): Promise<string | null> {
      const row = await d1
        .prepare("SELECT cover_image_key AS k FROM project WHERE id = ?")
        .bind(projectIdParam)
        .first<{ k: string | null }>();
      return row?.k ?? null;
    }

    it("is absent from updateProjectSchema", () => {
      expect(Object.keys(updateProjectSchema.shape)).not.toContain("coverImageKey");
      expect(Object.keys(updateProjectSchema.shape)).not.toContain("coverUnsplash");
      expect(Object.keys(updateProjectSchema.shape)).toContain("coverImagePosition");
    });

    it("leaves an existing cover key untouched when a PATCH tries to overwrite it", async () => {
      const victimKey = "project-cover/victim-user/secret.jpg";
      const projId = await seedProject(d1, workspaceId, {
        name: "Has A Cover",
        coverImageKey: victimKey,
      });

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}`,
        jsonRequest("PATCH", `/projects/${projId}`, {
          coverImageKey: "project-cover/attacker/forged.jpg",
        })
      );

      expect(res.status).toBe(200);
      expect(await storedCoverKey(projId)).toBe(victimKey);
      const body = await res.json<{ project: { coverImageKey: string | null } }>();
      expect(body.project.coverImageKey).toBe(victimKey);
    });

    it("does not let a project with no cover claim someone else's key (the forge case)", async () => {
      const projId = await seedProject(d1, workspaceId, { name: "No Cover" });

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}`,
        jsonRequest("PATCH", `/projects/${projId}`, {
          coverImageKey: "project-cover/other-workspace-user/private.jpg",
        })
      );

      expect(res.status).toBe(200);
      expect(await storedCoverKey(projId)).toBeNull();
    });

    it("ignores a null coverImageKey — a PATCH cannot clear someone's cover either", async () => {
      const victimKey = "project-cover/victim-user/keep-me.jpg";
      const projId = await seedProject(d1, workspaceId, {
        name: "Clear Attempt",
        coverImageKey: victimKey,
      });

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}`,
        jsonRequest("PATCH", `/projects/${projId}`, { coverImageKey: null })
      );

      expect(res.status).toBe(200);
      expect(await storedCoverKey(projId)).toBe(victimKey);
    });

    it("still applies legitimate fields sent alongside coverImageKey", async () => {
      const victimKey = "project-cover/victim-user/alongside.jpg";
      const projId = await seedProject(d1, workspaceId, {
        name: "Mixed Patch",
        coverImageKey: victimKey,
      });

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}`,
        jsonRequest("PATCH", `/projects/${projId}`, {
          name: "Mixed Patch Renamed",
          coverImagePosition: 42,
          coverImageKey: "project-cover/attacker/forged.jpg",
        })
      );

      expect(res.status).toBe(200);
      const body = await res.json<{
        project: { name: string; coverImagePosition: number | null };
      }>();
      expect(body.project.name).toBe("Mixed Patch Renamed");
      expect(body.project.coverImagePosition).toBe(42);
      expect(await storedCoverKey(projId)).toBe(victimKey);
    });
  });

  it("returns 400 for invalid status value", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${updateProjectId}`,
      jsonRequest("PATCH", `/projects/${updateProjectId}`, {
        status: "invalid-status",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });

  it("returns 400 when name is empty string", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${updateProjectId}`,
      jsonRequest("PATCH", `/projects/${updateProjectId}`, {
        name: "",
      })
    );

    expect(res.status).toBe(400);
  });

  it("can set description to null", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${updateProjectId}`,
      jsonRequest("PATCH", `/projects/${updateProjectId}`, {
        description: null,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ project: { description: string | null } }>();
    expect(body.project.description).toBeNull();
  });

  it("deletes project-scoped webhooks when archiving a project", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Archive Webhook Test" });
    await seedWebhook(d1, workspaceId, {
      name: "Project Webhook",
      projectId: projId,
      events: JSON.stringify(["task.created"]),
    });
    const wsHook = await seedWebhook(d1, workspaceId, {
      name: "Workspace Webhook",
      events: JSON.stringify(["task.created"]),
    });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}`,
      jsonRequest("PATCH", `/projects/${projId}`, { status: "archived" })
    );
    expect(res.status).toBe(200);

    const projectHooks = await d1
      .prepare("SELECT id FROM webhook WHERE projectId = ?")
      .bind(projId)
      .all();
    expect(projectHooks.results).toHaveLength(0);

    const wsHookRow = await d1
      .prepare("SELECT id FROM webhook WHERE id = ?")
      .bind(wsHook.id)
      .first();
    expect(wsHookRow).not.toBeNull();
  });
});

describe("deleteProject", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.delete(
      "/projects/:projectId",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-delete", role: "owner" },
      }),
      deleteProject
    );
    return app;
  }

  it("deletes a project and returns ok", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Delete Me",
    });
    const app = createApp();
    const res = await app.request(
      `/projects/${projId}`,
      jsonRequest("DELETE", `/projects/${projId}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const row = await d1.prepare("SELECT id FROM project WHERE id = ?").bind(projId).first();
    expect(row).toBeNull();
  });

  it("returns 404 for a nonexistent project", async () => {
    const app = createApp();
    const res = await app.request(
      "/projects/nonexistent-id",
      jsonRequest("DELETE", "/projects/nonexistent-id")
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Project not found");
  });

  it("deletes project even when it has tasks and task groups", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Delete With Tasks",
    });
    const groupId = crypto.randomUUID();
    const now = Date.now();
    await d1
      .prepare(
        "INSERT INTO task_group (id, projectId, name, is_completion_group, position, createdAt, updatedAt) VALUES (?, ?, ?, 0, 'a0', ?, ?)"
      )
      .bind(groupId, projId, "Backlog", now, now)
      .run();
    await d1
      .prepare(
        "INSERT INTO task (id, projectId, taskGroupId, title, completed, priority, position, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 'none', 'a0', ?, ?)"
      )
      .bind(crypto.randomUUID(), projId, groupId, "Some Task", now, now)
      .run();

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}`,
      jsonRequest("DELETE", `/projects/${projId}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);
  });
});

describe("duplicateProject", () => {
  function createApp(authUser = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/duplicate",
      fakeAuth(d1, authUser, {
        workspaceMembership: { id: "wm-dup", role: "owner" },
      }),
      validateBody(duplicateProjectSchema),
      duplicateProject
    );
    return app;
  }

  it("duplicates project settings with correct defaults", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Original",
      description: "A test description",
      icon: "rocket",
      theme: "blue",
      budget: 50000,
      autoAssignCreator: true,
      status: "archived",
    });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: Record<string, unknown> }>();
    const p = body.project;
    expect(p.name).toBe("Original (copy)");
    expect(p.description).toBe("A test description");
    expect(p.icon).toBe("rocket");
    expect(p.theme).toBe("blue");
    expect(p.budget).toBe(50000);
    expect(p.autoAssignCreator).toBe(true);
    expect(p.status).toBe("active");
    expect(p.coverImageKey).toBeNull();
    expect(p.coverImagePosition).toBeNull();
    expect(p.coverUnsplash).toBeNull();
    expect(p.id).not.toBe(projId);
  });

  it("duplicates task groups with attributes preserved", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Group Source" });
    await seedTaskGroup(d1, projId, { name: "Backlog", position: "a0" });
    await seedTaskGroup(d1, projId, { name: "In Progress", position: "a1" });
    await seedTaskGroup(d1, projId, { name: "Done", position: "a2", isCompletionGroup: true });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string } }>();
    const newProjId = body.project.id;

    const groups = await d1
      .prepare(
        "SELECT name, position, is_completion_group FROM task_group WHERE projectId = ? ORDER BY position"
      )
      .bind(newProjId)
      .all();

    expect(groups.results).toHaveLength(3);
    expect(groups.results[0]).toMatchObject({
      name: "Backlog",
      position: "a0",
      is_completion_group: 0,
    });
    expect(groups.results[1]).toMatchObject({
      name: "In Progress",
      position: "a1",
      is_completion_group: 0,
    });
    expect(groups.results[2]).toMatchObject({
      name: "Done",
      position: "a2",
      is_completion_group: 1,
    });
  });

  it("duplicates labels with name and color", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Label Source" });
    await seedLabel(d1, projId, "Bug", "#ef4444");
    await seedLabel(d1, projId, "Feature", "#22c55e");

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string } }>();

    const labels = await d1
      .prepare("SELECT name, color FROM label WHERE projectId = ? ORDER BY name")
      .bind(body.project.id)
      .all();

    expect(labels.results).toHaveLength(2);
    expect(labels.results[0]).toMatchObject({ name: "Bug", color: "#ef4444" });
    expect(labels.results[1]).toMatchObject({ name: "Feature", color: "#22c55e" });
  });

  it("adds duplicating user as admin by default (no members copied)", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "No Members" });
    await seedProjectMember(d1, projId, TEST_USER.id, "admin");
    await seedProjectMember(d1, projId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string } }>();

    const members = await d1
      .prepare("SELECT userId, role FROM project_member WHERE projectId = ?")
      .bind(body.project.id)
      .all();

    expect(members.results).toHaveLength(1);
    expect(members.results[0]).toMatchObject({ userId: TEST_USER.id, role: "admin" });
  });

  it("copies members when includeMembers is true", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "With Members" });
    await seedProjectMember(d1, projId, TEST_USER.id, "admin");
    await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, { includeMembers: true })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();

    const members = await d1
      .prepare("SELECT userId, role FROM project_member WHERE projectId = ? ORDER BY role")
      .bind(body.project.id)
      .all();

    expect(members.results).toHaveLength(2);
    expect(members.results).toContainEqual(
      expect.objectContaining({ userId: TEST_USER.id, role: "admin" })
    );
    expect(members.results).toContainEqual(
      expect.objectContaining({ userId: TEST_USER_2.id, role: "viewer" })
    );
    expect(body.skippedMemberIds).toEqual([]);
  });

  describe("orphaned project members", () => {
    const ORPHAN_USER = makeTestUser("dup-orphan-user-id", "Offboarded User");
    const ORPHAN_USER_ID = ORPHAN_USER.id;

    beforeAll(async () => {
      await seedUser(d1, ORPHAN_USER);
    });

    it("does not copy a source member who is no longer a workspace member", async () => {
      const projId = await seedProject(d1, workspaceId, { name: "Has Orphan" });
      await seedProjectMember(d1, projId, TEST_USER.id, "admin");
      await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");
      await seedProjectMember(d1, projId, ORPHAN_USER_ID, "member");

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}/duplicate`,
        jsonRequest("POST", `/projects/${projId}/duplicate`, { includeMembers: true })
      );

      expect(res.status).toBe(201);
      const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();

      const members = await d1
        .prepare("SELECT userId, role FROM project_member WHERE projectId = ?")
        .bind(body.project.id)
        .all<{ userId: string; role: string }>();
      const copiedIds = members.results.map((m) => m.userId);

      expect(copiedIds).not.toContain(ORPHAN_USER_ID);
      expect(members.results).toContainEqual(
        expect.objectContaining({ userId: TEST_USER_2.id, role: "viewer" })
      );
      expect(members.results).toContainEqual(
        expect.objectContaining({ userId: TEST_USER.id, role: "admin" })
      );
      expect(members.results).toHaveLength(2);

      expect(body.skippedMemberIds).toEqual([ORPHAN_USER_ID]);

      const sourceMembers = await d1
        .prepare("SELECT userId FROM project_member WHERE projectId = ?")
        .bind(projId)
        .all<{ userId: string }>();
      expect(sourceMembers.results.map((m) => m.userId)).toContain(ORPHAN_USER_ID);
    });

    it("still produces a usable project when every source member is orphaned", async () => {
      const projId = await seedProject(d1, workspaceId, { name: "All Orphans" });
      await seedProjectMember(d1, projId, ORPHAN_USER_ID, "admin");

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}/duplicate`,
        jsonRequest("POST", `/projects/${projId}/duplicate`, { includeMembers: true })
      );

      expect(res.status).toBe(201);
      const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();

      const members = await d1
        .prepare("SELECT userId, role FROM project_member WHERE projectId = ?")
        .bind(body.project.id)
        .all<{ userId: string; role: string }>();

      expect(members.results).toEqual([
        expect.objectContaining({ userId: TEST_USER.id, role: "admin" }),
      ]);
      expect(body.skippedMemberIds).toEqual([ORPHAN_USER_ID]);
    });

    it("never copies orphans when includeMembers is false, and reports nothing skipped", async () => {
      const projId = await seedProject(d1, workspaceId, { name: "Orphan No Include" });
      await seedProjectMember(d1, projId, ORPHAN_USER_ID, "member");
      await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}/duplicate`,
        jsonRequest("POST", `/projects/${projId}/duplicate`, {})
      );

      expect(res.status).toBe(201);
      const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();

      const members = await d1
        .prepare("SELECT userId FROM project_member WHERE projectId = ?")
        .bind(body.project.id)
        .all<{ userId: string }>();

      expect(members.results.map((m) => m.userId)).toEqual([TEST_USER.id]);
      expect(body.skippedMemberIds).toEqual([]);
    });

    it("does not copy a source member who belongs to a different workspace", async () => {
      const projId = await seedProject(d1, workspaceId, { name: "Has Foreign Member" });
      await seedProjectMember(d1, projId, TEST_USER.id, "admin");
      await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");
      await seedProjectMember(d1, projId, FOREIGN_WORKSPACE_USER_ID, "member");

      const app = createApp();
      const res = await app.request(
        `/projects/${projId}/duplicate`,
        jsonRequest("POST", `/projects/${projId}/duplicate`, { includeMembers: true })
      );

      expect(res.status).toBe(201);
      const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();

      const members = await d1
        .prepare("SELECT userId, role FROM project_member WHERE projectId = ?")
        .bind(body.project.id)
        .all<{ userId: string; role: string }>();

      expect(members.results.map((m) => m.userId)).not.toContain(FOREIGN_WORKSPACE_USER_ID);
      expect(members.results).toContainEqual(
        expect.objectContaining({ userId: TEST_USER.id, role: "admin" })
      );
      expect(members.results).toContainEqual(
        expect.objectContaining({ userId: TEST_USER_2.id, role: "viewer" })
      );
      expect(members.results).toHaveLength(2);

      expect(body.skippedMemberIds).toEqual([FOREIGN_WORKSPACE_USER_ID]);

      const copiedProject = await d1
        .prepare("SELECT workspaceId FROM project WHERE id = ?")
        .bind(body.project.id)
        .first<{ workspaceId: string }>();
      expect(copiedProject!.workspaceId).toBe(workspaceId);
      expect(copiedProject!.workspaceId).not.toBe(foreignWorkspaceId);
    });
  });

  it("duplicating user is promoted to admin even if they were member in source", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Promote Admin" });
    await seedProjectMember(d1, projId, TEST_USER.id, "member");
    await seedProjectMember(d1, projId, TEST_USER_2.id, "admin");

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, { includeMembers: true })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string } }>();

    const members = await d1
      .prepare("SELECT userId, role FROM project_member WHERE projectId = ?")
      .bind(body.project.id)
      .all();

    const userEntries = members.results.filter(
      (m: Record<string, unknown>) => m.userId === TEST_USER.id
    );
    expect(userEntries).toHaveLength(1);
    expect(userEntries[0]).toMatchObject({ role: "admin" });
  });

  it("returns 404 for a nonexistent project", async () => {
    const app = createApp();
    const res = await app.request(
      "/projects/nonexistent-id/duplicate",
      jsonRequest("POST", "/projects/nonexistent-id/duplicate", {})
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Project not found");
  });

  it("truncates name when source name is near max length", async () => {
    const longName = "A".repeat(100);
    const projId = await seedProject(d1, workspaceId, { name: longName });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { name: string } }>();
    expect(body.project.name).toBe("A".repeat(93) + " (copy)");
    expect(body.project.name.length).toBeLessThanOrEqual(100);
  });

  it("duplicates project with no task groups or labels", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Empty Project" });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/duplicate`,
      jsonRequest("POST", `/projects/${projId}/duplicate`, {})
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string; name: string } }>();
    expect(body.project.name).toBe("Empty Project (copy)");

    const groups = await d1
      .prepare("SELECT id FROM task_group WHERE projectId = ?")
      .bind(body.project.id)
      .all();
    expect(groups.results).toHaveLength(0);

    const labels = await d1
      .prepare("SELECT id FROM label WHERE projectId = ?")
      .bind(body.project.id)
      .all();
    expect(labels.results).toHaveLength(0);
  });
});

describe("listMembers", () => {
  let memberProjectId: string;

  beforeAll(async () => {
    memberProjectId = await seedProject(d1, workspaceId, {
      name: "Member Project",
    });
    await seedProjectMember(d1, memberProjectId, TEST_USER.id, "admin");
    await seedProjectMember(d1, memberProjectId, TEST_USER_2.id, "member");
  });

  function createApp() {
    const app = new Hono<AppEnv>();
    app.get(
      "/projects/:projectId/members",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-list-members", role: "owner" },
      }),
      listMembers
    );
    return app;
  }

  it("returns project members with user details", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${memberProjectId}/members`,
      jsonRequest("GET", `/projects/${memberProjectId}/members`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      members: Array<{ userId: string; user: { name: string; email: string } }>;
    }>();
    expect(body.members.length).toBe(2);

    const userIds = body.members.map((m) => m.userId).sort();
    expect(userIds).toEqual([TEST_USER.id, TEST_USER_2.id].sort());

    for (const m of body.members) {
      expect(m.user).toBeDefined();
      expect(typeof m.user.name).toBe("string");
      expect(typeof m.user.email).toBe("string");
    }
  });

  it("returns empty array for project with no members", async () => {
    const emptyProjId = await seedProject(d1, workspaceId, {
      name: "No Members",
    });
    const app = createApp();
    const res = await app.request(
      `/projects/${emptyProjId}/members`,
      jsonRequest("GET", `/projects/${emptyProjId}/members`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ members: Array<unknown> }>();
    expect(body.members).toEqual([]);
  });
});

describe("addMember", () => {
  let addMemberProjectId: string;

  beforeAll(async () => {
    addMemberProjectId = await seedProject(d1, workspaceId, {
      name: "Add Member Project",
    });
  });

  function createApp() {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/members",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-add-member", role: "owner" },
      }),
      validateBody(addProjectMemberSchema),
      addMember
    );
    return app;
  }

  it("adds a workspace member to the project and returns 201", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        userId: TEST_USER_2.id,
        role: "member",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ member: { projectId: string; userId: string; role: string } }>();
    expect(body.member.projectId).toBe(addMemberProjectId);
    expect(body.member.userId).toBe(TEST_USER_2.id);
    expect(body.member.role).toBe("member");
  });

  it("returns 409 when adding a duplicate member", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        userId: TEST_USER_2.id,
        role: "member",
      })
    );

    expect(res.status).toBe(409);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("User is already a project member");
  });

  it("returns 400 when user is not a workspace member", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        userId: "non-workspace-user-id",
        role: "member",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("User is not a member of the workspace");
  });

  it("returns 400 when the user is a member of a DIFFERENT workspace", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        userId: FOREIGN_WORKSPACE_USER_ID,
        role: "member",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("User is not a member of the workspace");

    const row = await d1
      .prepare("SELECT id FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(addMemberProjectId, FOREIGN_WORKSPACE_USER_ID)
      .first();
    expect(row).toBeNull();
  });

  it("returns 400 for invalid role", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        userId: TEST_USER.id,
        role: "superadmin",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });

  it("returns 400 when userId is missing", async () => {
    const app = createApp();
    const res = await app.request(
      `/projects/${addMemberProjectId}/members`,
      jsonRequest("POST", `/projects/${addMemberProjectId}/members`, {
        role: "member",
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });

  it("creates a notification for the added user", async () => {
    const notifProjId = await seedProject(d1, workspaceId, {
      name: "Notif Project",
    });

    const app = createApp();
    await app.request(
      `/projects/${notifProjId}/members`,
      jsonRequest("POST", `/projects/${notifProjId}/members`, {
        userId: TEST_USER_2.id,
        role: "viewer",
      })
    );

    const row = await d1
      .prepare(
        "SELECT * FROM notification WHERE userId = ? AND type = 'project_member_added' AND projectId = ?"
      )
      .bind(TEST_USER_2.id, notifProjId)
      .first();
    expect(row).not.toBeNull();
    expect(row!.type).toBe("project_member_added");
  });
});

describe("updateMemberRole", () => {
  function createApp(user: TestUserFixture = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.patch(
      "/projects/:projectId/members/:userId",
      fakeAuth(d1, user, {
        workspaceMembership: { id: "wm-update-role", role: "owner" },
      }),
      requireAccess("project", "admin"),
      validateBody(updateProjectMemberRoleSchema),
      updateMemberRole
    );
    return app;
  }

  async function patchRole(app: Hono<AppEnv>, projId: string, userId: string, role: string) {
    const path = `/projects/${projId}/members/${userId}`;
    return app.request(path, jsonRequest("PATCH", path, { role }));
  }

  it("changes a member's role and returns the updated row", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Role Change Project" });
    await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");

    const res = await patchRole(createApp(), projId, TEST_USER_2.id, "admin");

    expect(res.status).toBe(200);
    const body = await res.json<{ member: { userId: string; role: string } }>();
    expect(body.member).toMatchObject({ userId: TEST_USER_2.id, role: "admin" });

    const row = await d1
      .prepare("SELECT role FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(projId, TEST_USER_2.id)
      .first<{ role: string }>();
    expect(row?.role).toBe("admin");
  });

  it("changes the role in ONLY the named project", async () => {
    const targetProjId = await seedProject(d1, workspaceId, { name: "Scoped Role Target" });
    const bystanderProjId = await seedProject(d1, workspaceId, { name: "Scoped Role Bystander" });
    const foreignProjId = await seedProject(d1, foreignWorkspaceId, {
      name: "Scoped Role Foreign Bystander",
    });
    await seedProjectMember(d1, targetProjId, TEST_USER_2.id, "viewer");
    await seedProjectMember(d1, bystanderProjId, TEST_USER_2.id, "viewer");
    await seedProjectMember(d1, foreignProjId, TEST_USER_2.id, "viewer");

    const res = await patchRole(createApp(), targetProjId, TEST_USER_2.id, "admin");
    expect(res.status).toBe(200);

    const rows = await d1
      .prepare("SELECT projectId, role FROM project_member WHERE userId = ?")
      .bind(TEST_USER_2.id)
      .all<{ projectId: string; role: string }>();
    const byProject = new Map(rows.results.map((r) => [r.projectId, r.role]));
    expect(byProject.get(targetProjId)).toBe("admin");
    expect(byProject.get(bystanderProjId)).toBe("viewer");
    expect(byProject.get(foreignProjId)).toBe("viewer");
  });

  it("returns 404 when the target has no membership row in this project", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Role Change Absent Target" });

    const res = await patchRole(createApp(), projId, TEST_USER_2.id, "admin");

    expect(res.status).toBe(404);
    expect((await res.json<{ error: string }>()).error).toBe("Member not found");
  });

  it("refuses to let an admin change their own role", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Self Role Change" });
    await seedProjectMember(d1, projId, TEST_USER.id, "admin");

    const res = await patchRole(createApp(), projId, TEST_USER.id, "viewer");

    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe(
      "You cannot change your own project role"
    );

    const row = await d1
      .prepare("SELECT role FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(projId, TEST_USER.id)
      .first<{ role: string }>();
    expect(row?.role).toBe("admin");
  });

  it("treats an unchanged role as a no-op and does not touch the project", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "No Op Role Change" });
    await seedProjectMember(d1, projId, TEST_USER_2.id, "member");

    const before = await d1
      .prepare("SELECT updatedAt FROM project WHERE id = ?")
      .bind(projId)
      .first<{ updatedAt: number }>();

    const res = await patchRole(createApp(), projId, TEST_USER_2.id, "member");

    expect(res.status).toBe(200);
    const body = await res.json<{ member: { role: string } }>();
    expect(body.member.role).toBe("member");

    const after = await d1
      .prepare("SELECT updatedAt FROM project WHERE id = ?")
      .bind(projId)
      .first<{ updatedAt: number }>();
    expect(after?.updatedAt).toBe(before?.updatedAt);
  });

  it("returns 400 for a role outside PROJECT_ROLES", async () => {
    const projId = await seedProject(d1, workspaceId, { name: "Invalid Role Change" });
    await seedProjectMember(d1, projId, TEST_USER_2.id, "member");

    const res = await patchRole(createApp(), projId, TEST_USER_2.id, "owner");

    expect(res.status).toBe(400);

    const row = await d1
      .prepare("SELECT role FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(projId, TEST_USER_2.id)
      .first<{ role: string }>();
    expect(row?.role).toBe("member");
  });
});

describe("removeMember", () => {
  function createApp() {
    const app = new Hono<AppEnv>();
    app.delete(
      "/projects/:projectId/members/:userId",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-remove-member", role: "owner" },
      }),
      removeMember
    );
    return app;
  }

  it("removes a member from the project", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Remove Member Project",
    });
    await seedProjectMember(d1, projId, TEST_USER_2.id, "member");

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/members/${TEST_USER_2.id}`,
      jsonRequest("DELETE", `/projects/${projId}/members/${TEST_USER_2.id}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const row = await d1
      .prepare("SELECT id FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(projId, TEST_USER_2.id)
      .first();
    expect(row).toBeNull();
  });

  it("removes the membership from ONLY the named project", async () => {
    const targetProjId = await seedProject(d1, workspaceId, {
      name: "Scoped Remove Target",
    });
    const bystanderProjId = await seedProject(d1, workspaceId, {
      name: "Scoped Remove Bystander",
    });
    const foreignProjId = await seedProject(d1, foreignWorkspaceId, {
      name: "Scoped Remove Foreign Bystander",
    });
    await seedProjectMember(d1, targetProjId, TEST_USER_2.id, "member");
    await seedProjectMember(d1, bystanderProjId, TEST_USER_2.id, "admin");
    await seedProjectMember(d1, foreignProjId, TEST_USER_2.id, "viewer");

    const before = await d1
      .prepare("SELECT COUNT(*) AS n FROM project_member WHERE userId = ?")
      .bind(TEST_USER_2.id)
      .first<{ n: number }>();

    const app = createApp();
    const res = await app.request(
      `/projects/${targetProjId}/members/${TEST_USER_2.id}`,
      jsonRequest("DELETE", `/projects/${targetProjId}/members/${TEST_USER_2.id}`)
    );
    expect(res.status).toBe(200);

    const removed = await d1
      .prepare("SELECT id FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(targetProjId, TEST_USER_2.id)
      .first();
    expect(removed).toBeNull();

    const bystander = await d1
      .prepare("SELECT role FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(bystanderProjId, TEST_USER_2.id)
      .first<{ role: string }>();
    expect(bystander).not.toBeNull();
    expect(bystander!.role).toBe("admin");

    const foreignBystander = await d1
      .prepare("SELECT role FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(foreignProjId, TEST_USER_2.id)
      .first<{ role: string }>();
    expect(foreignBystander).not.toBeNull();
    expect(foreignBystander!.role).toBe("viewer");

    const after = await d1
      .prepare("SELECT COUNT(*) AS n FROM project_member WHERE userId = ?")
      .bind(TEST_USER_2.id)
      .first<{ n: number }>();
    expect(after!.n).toBe(before!.n - 1);
  });

  it("returns 404 for a nonexistent membership", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Remove 404 Project",
    });

    const app = createApp();
    const res = await app.request(
      `/projects/${projId}/members/nonexistent-user-id`,
      jsonRequest("DELETE", `/projects/${projId}/members/nonexistent-user-id`)
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Member not found");
  });

  it("is idempotent — removing already-removed member returns 404", async () => {
    const projId = await seedProject(d1, workspaceId, {
      name: "Idempotent Remove",
    });
    await seedProjectMember(d1, projId, TEST_USER_2.id, "viewer");

    const app = createApp();

    const res1 = await app.request(
      `/projects/${projId}/members/${TEST_USER_2.id}`,
      jsonRequest("DELETE", `/projects/${projId}/members/${TEST_USER_2.id}`)
    );
    expect(res1.status).toBe(200);

    const res2 = await app.request(
      `/projects/${projId}/members/${TEST_USER_2.id}`,
      jsonRequest("DELETE", `/projects/${projId}/members/${TEST_USER_2.id}`)
    );
    expect(res2.status).toBe(404);
  });
});

describe("project cover image handlers", () => {
  let coverD1: D1Database;
  let coverStorage: R2Bucket;
  let coverDispose: () => Promise<void>;
  let coverWorkspaceId: string;

  beforeAll(async () => {
    const result = await createTestD1WithR2();
    coverD1 = result.d1;
    coverStorage = result.storage;
    coverDispose = result.dispose;

    await seedUser(coverD1);
    await seedUser(coverD1, TEST_USER_2);
    coverWorkspaceId = await seedWorkspace(coverD1, TEST_USER.id);
  });

  afterAll(async () => {
    await coverDispose();
  });

  function coverAuth(opts?: {
    user?: typeof TEST_USER | typeof TEST_USER_2;
    storage?: R2Bucket | null;
    unsplashAccessKey?: string | null;
  }): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
      if (!c.env) {
        (c as unknown as { env: Record<string, unknown> }).env = {};
      }
      const envRec = c.env as Record<string, unknown>;
      envRec.DB = coverD1;
      if (opts?.storage !== null) {
        envRec.STORAGE = opts?.storage ?? coverStorage;
      }
      if (opts?.unsplashAccessKey !== null) {
        envRec.UNSPLASH_ACCESS_KEY = opts?.unsplashAccessKey ?? "test-access-key";
        envRec.UNSPLASH_APP_NAME = "cadence-test";
      }

      c.set("db", createDb(coverD1));
      c.set("user", (opts?.user ?? TEST_USER) as never);
      c.set("session", null);
      c.set("requestId", "test-request-id");

      await next();
    };
  }

  function unsplashRequest(projectId: string, payload: UnsplashCoverPayload): Request {
    return new Request(`http://localhost/projects/${projectId}/cover/unsplash`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  function uploadRequest(projectId: string, file: File): Request {
    const form = new FormData();
    form.append("file", file);
    return new Request(`http://localhost/projects/${projectId}/cover`, {
      method: "PUT",
      body: form,
    });
  }

  async function readCoverState(projectId: string) {
    const row = await coverD1
      .prepare("SELECT cover_image_key AS k, cover_unsplash AS u FROM project WHERE id = ?")
      .bind(projectId)
      .first<{ k: string | null; u: string | null }>();
    return {
      coverImageKey: row?.k ?? null,
      coverUnsplash: row?.u ? (JSON.parse(row.u) as StoredUnsplashCoverPayload) : null,
    };
  }

  let fetchSpy: ReturnType<typeof installFetchSpy>;

  beforeEach(() => {
    fetchSpy = installFetchSpy();
  });

  afterEach(() => {
    fetchSpy.restore();
  });

  it("applies an Unsplash cover on a project with no existing cover and tracks download once", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "No Cover",
    });

    const app = new Hono<AppEnv>();
    app.put(
      "/projects/:projectId/cover/unsplash",
      coverAuth(),
      validateBody(unsplashCoverPayloadSchema),
      applyProjectUnsplashCover
    );

    const payload = sampleUnsplashPayload("p-apply-fresh");
    const res = await app.request(unsplashRequest(projectId, payload));
    expect(res.status).toBe(200);

    const body = await res.json<{
      coverImageKey: string | null;
      coverUnsplash: StoredUnsplashCoverPayload | null;
    }>();
    expect(body.coverImageKey).toBeNull();
    expect(body.coverUnsplash).toMatchObject({ id: "p-apply-fresh" });

    const state = await readCoverState(projectId);
    expect(state.coverImageKey).toBeNull();
    expect(state.coverUnsplash?.id).toBe("p-apply-fresh");

    const matching = fetchSpy.calls.filter(
      ([url]) => typeof url === "string" && url.startsWith(payload.downloadLocation)
    );
    expect(matching.length).toBe(1);
    const init = matching[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Client-ID test-access-key");
  });

  it("applies an Unsplash cover on a project that had an R2 upload, deleting the R2 object and upload row", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Swap R2 -> Unsplash",
    });

    const uploadApp = new Hono<AppEnv>();
    uploadApp.put("/projects/:projectId/cover", coverAuth(), uploadProjectCover);
    const uploadRes = await uploadApp.request(uploadRequest(projectId, fakeCoverPngFile()));
    expect(uploadRes.status).toBe(200);
    const uploaded = await uploadRes.json<{ coverImageKey: string }>();
    const oldKey = uploaded.coverImageKey;
    const oldObj = await coverStorage.get(oldKey);
    expect(oldObj).not.toBeNull();

    const app = new Hono<AppEnv>();
    app.put(
      "/projects/:projectId/cover/unsplash",
      coverAuth(),
      validateBody(unsplashCoverPayloadSchema),
      applyProjectUnsplashCover
    );
    const payload = sampleUnsplashPayload("p-swap-r2-us");
    const res = await app.request(unsplashRequest(projectId, payload));
    expect(res.status).toBe(200);

    const state = await readCoverState(projectId);
    expect(state.coverImageKey).toBeNull();
    expect(state.coverUnsplash?.id).toBe("p-swap-r2-us");

    const cleaned = await coverStorage.get(oldKey);
    expect(cleaned).toBeNull();
    const uploadRow = await coverD1
      .prepare("SELECT id FROM upload WHERE key = ?")
      .bind(oldKey)
      .first();
    expect(uploadRow).toBeNull();
  });

  it("uploading an R2 cover after an Unsplash cover clears coverUnsplash (XOR)", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Swap Unsplash -> R2",
      coverUnsplash: sampleUnsplashPayload("p-pre-existing"),
    });

    const app = new Hono<AppEnv>();
    app.put("/projects/:projectId/cover", coverAuth(), uploadProjectCover);
    const res = await app.request(uploadRequest(projectId, fakeCoverPngFile()));
    expect(res.status).toBe(200);
    const body = await res.json<{
      coverImageKey: string;
      coverUnsplash: StoredUnsplashCoverPayload | null;
    }>();
    expect(body.coverImageKey).toMatch(/^project-cover\//);
    expect(body.coverUnsplash).toBeNull();

    const state = await readCoverState(projectId);
    expect(state.coverImageKey).toBe(body.coverImageKey);
    expect(state.coverUnsplash).toBeNull();
  });

  it("deleting a cover when Unsplash was set nulls both columns (no R2 cleanup needed)", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Delete Unsplash",
      coverUnsplash: sampleUnsplashPayload("p-del-us"),
    });

    const app = new Hono<AppEnv>();
    app.delete("/projects/:projectId/cover", coverAuth(), deleteProjectCover);

    const res = await app.request(
      new Request(`http://localhost/projects/${projectId}/cover`, {
        method: "DELETE",
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const state = await readCoverState(projectId);
    expect(state.coverImageKey).toBeNull();
    expect(state.coverUnsplash).toBeNull();
  });

  it("deleting a cover when R2 was set removes the R2 object and nulls both columns", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Delete R2",
    });

    const uploadApp = new Hono<AppEnv>();
    uploadApp.put("/projects/:projectId/cover", coverAuth(), uploadProjectCover);
    const uploadRes = await uploadApp.request(uploadRequest(projectId, fakeCoverPngFile()));
    expect(uploadRes.status).toBe(200);
    const { coverImageKey: key } = await uploadRes.json<{
      coverImageKey: string;
    }>();

    const delApp = new Hono<AppEnv>();
    delApp.delete("/projects/:projectId/cover", coverAuth(), deleteProjectCover);
    const res = await delApp.request(
      new Request(`http://localhost/projects/${projectId}/cover`, {
        method: "DELETE",
      })
    );
    expect(res.status).toBe(200);

    const state = await readCoverState(projectId);
    expect(state.coverImageKey).toBeNull();
    expect(state.coverUnsplash).toBeNull();

    const obj = await coverStorage.get(key);
    expect(obj).toBeNull();
  });

  it("returns 503 when UNSPLASH_ACCESS_KEY is absent", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "No Unsplash Config",
    });

    const app = new Hono<AppEnv>();
    app.put(
      "/projects/:projectId/cover/unsplash",
      coverAuth({ unsplashAccessKey: null }),
      validateBody(unsplashCoverPayloadSchema),
      applyProjectUnsplashCover
    );

    const res = await app.request(unsplashRequest(projectId, sampleUnsplashPayload("p-503")));
    expect(res.status).toBe(503);
    const body = await res.json<{ error: string }>();
    expect(body.error).toContain("Unsplash");
  });

  it("project detail response includes coverUnsplash (null when unset, object when applied)", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Detail Reads",
    });

    const getApp = new Hono<AppEnv>();
    getApp.get("/projects/:projectId", coverAuth(), getProject);

    const r1 = await getApp.request(
      `/projects/${projectId}`,
      jsonRequest("GET", `/projects/${projectId}`)
    );
    expect(r1.status).toBe(200);
    const body1 = await r1.json<{
      project: {
        coverImageKey: string | null;
        coverUnsplash: StoredUnsplashCoverPayload | null;
      };
    }>();
    expect(body1.project).toHaveProperty("coverUnsplash");
    expect(body1.project.coverUnsplash).toBeNull();

    const applyApp = new Hono<AppEnv>();
    applyApp.put(
      "/projects/:projectId/cover/unsplash",
      coverAuth(),
      validateBody(unsplashCoverPayloadSchema),
      applyProjectUnsplashCover
    );
    const applyRes = await applyApp.request(
      unsplashRequest(projectId, sampleUnsplashPayload("p-detail-reads"))
    );
    expect(applyRes.status).toBe(200);

    const r2 = await getApp.request(
      `/projects/${projectId}`,
      jsonRequest("GET", `/projects/${projectId}`)
    );
    const body2 = await r2.json<{
      project: { coverUnsplash: StoredUnsplashCoverPayload | null };
    }>();
    expect(body2.project.coverUnsplash?.id).toBe("p-detail-reads");
  });

  it("duplicating a project with a coverUnsplash set does not carry it over", async () => {
    const projectId = await seedProject(coverD1, coverWorkspaceId, {
      name: "Dup Source",
      coverUnsplash: sampleUnsplashPayload("p-dup-src"),
    });

    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/duplicate",
      coverAuth(),
      validateBody(duplicateProjectSchema),
      duplicateProject
    );

    const res = await app.request(
      `/projects/${projectId}/duplicate`,
      jsonRequest("POST", `/projects/${projectId}/duplicate`, {})
    );
    expect(res.status).toBe(201);
    const body = await res.json<{
      project: { id: string; coverUnsplash: StoredUnsplashCoverPayload | null };
    }>();
    expect(body.project.coverUnsplash).toBeNull();

    const state = await readCoverState(body.project.id);
    expect(state.coverUnsplash).toBeNull();
  });
});

function createRoutedApp(user: TestUserFixture = TEST_USER) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, user));
  app.route("/", projectRoutes);
  return app;
}

async function whileRefusing<T>(
  operation: "INSERT ON label" | "DELETE ON webhook",
  work: () => T | Promise<T>
): Promise<T> {
  await d1
    .prepare(
      `CREATE TRIGGER refuse_write BEFORE ${operation} BEGIN SELECT RAISE(ABORT, 'write refused'); END`
    )
    .run();
  try {
    return await work();
  } finally {
    await d1.prepare("DROP TRIGGER refuse_write").run();
  }
}

describe("a workspace of 120 projects", () => {
  const PROJECT_COUNT = 120;
  const MEMBER_PROJECT_COUNT = 110;
  let largeWorkspaceId: string;
  let projectIds: string[];

  interface ListedProject {
    id: string;
    position: string | null;
    memberCount: number;
    taskGroupCount: number;
  }

  async function list(user: TestUserFixture): Promise<ListedProject[]> {
    const res = await createRoutedApp(user).request(`/workspaces/${largeWorkspaceId}/projects`);
    expect(res.status).toBe(200);
    return (await res.json<{ projects: ListedProject[] }>()).projects;
  }

  beforeEach(async () => {
    largeWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
    await seedWorkspaceMember(d1, largeWorkspaceId, TEST_USER_2.id, "member");
    projectIds = await Promise.all(
      Array.from({ length: PROJECT_COUNT }, async (_, i) => {
        const projectId = await seedProject(d1, largeWorkspaceId, { name: `Project ${i}` });
        await seedProjectMember(d1, projectId, TEST_USER.id, "admin");
        if (i < MEMBER_PROJECT_COUNT) await seedProjectMember(d1, projectId, TEST_USER_2.id);
        return projectId;
      })
    );
    await seedTaskGroup(d1, projectIds[0], { position: "a0" });
    await seedTaskGroup(d1, projectIds[0], { position: "a1" });
    await seedTaskGroup(d1, projectIds[PROJECT_COUNT - 1], { position: "a0" });
  });

  async function placeInReverse() {
    const positions = generateNKeysBetween(null, null, PROJECT_COUNT).reverse();
    await d1.batch(
      projectIds.map((id, i) =>
        d1.prepare("UPDATE project SET position = ? WHERE id = ?").bind(positions[i], id)
      )
    );
  }

  it("lists every project by position, with its counts, for an owner", async () => {
    await placeInReverse();

    const projects = await list(TEST_USER);

    expect(projects.map((p) => p.id)).toEqual([...projectIds].reverse());
    expect(projects.map((p) => p.memberCount)).toEqual(
      projectIds.map((_, i) => (i < MEMBER_PROJECT_COUNT ? 2 : 1)).reverse()
    );
    expect(projects.map((p) => p.taskGroupCount)).toEqual(
      projectIds.map((_, i) => (i === 0 ? 2 : i === PROJECT_COUNT - 1 ? 1 : 0)).reverse()
    );
  });

  it("lists only a plain member's own projects", async () => {
    await placeInReverse();

    const projects = await list(TEST_USER_2);

    expect(projects.map((p) => p.id)).toEqual(projectIds.slice(0, MEMBER_PROJECT_COUNT).reverse());
    expect(projects.every((p) => p.memberCount === 2)).toBe(true);
  });

  it("gives every unplaced project a distinct position that the next listing keeps", async () => {
    const first = await list(TEST_USER);
    const second = await list(TEST_USER);

    expect(first.every((p) => p.position !== null)).toBe(true);
    expect(new Set(first.map((p) => p.position)).size).toBe(PROJECT_COUNT);
    expect(second.map(({ id, position }) => ({ id, position }))).toEqual(
      first.map(({ id, position }) => ({ id, position }))
    );
  });
});

describe("duplicating a project with 50 labels, 50 members and 30 columns", () => {
  const LABEL_COUNT = 50;
  const MEMBER_COUNT = 50;
  const COLUMN_COUNT = 30;
  let sourceId: string;
  let largeWorkspaceId: string;

  beforeAll(async () => {
    largeWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
    sourceId = await seedProject(d1, largeWorkspaceId, { name: "Large" });
    await seedProjectMember(d1, sourceId, TEST_USER.id, "admin");
    for (let i = 1; i < MEMBER_COUNT; i++) {
      const member = makeTestUser(`large-member-${i}`, `Large Member ${i}`);
      await seedUser(d1, member);
      await seedWorkspaceMember(d1, largeWorkspaceId, member.id, "member");
      await seedProjectMember(d1, sourceId, member.id, i % 2 === 0 ? "viewer" : "member");
    }
    for (let i = 0; i < LABEL_COUNT; i++) {
      await seedLabel(d1, sourceId, `Label ${i}`, `#0000${String(i).padStart(2, "0")}`);
    }
    const positions = generateNKeysBetween(null, null, COLUMN_COUNT);
    for (const [i, position] of positions.entries()) {
      await seedTaskGroup(d1, sourceId, {
        name: `Column ${i}`,
        position,
        isCompletionGroup: i === COLUMN_COUNT - 1,
      });
    }
    await d1
      .prepare("UPDATE task_group SET color = '#22c55e' WHERE projectId = ? AND name = 'Column 3'")
      .bind(sourceId)
      .run();
  });

  async function rowsOf(projectId: string) {
    const select = async (query: string) =>
      (await d1.prepare(query).bind(projectId).all<Record<string, unknown>>()).results;
    return {
      labels: await select("SELECT name, color FROM label WHERE projectId = ? ORDER BY name"),
      members: await select(
        "SELECT userId, role FROM project_member WHERE projectId = ? ORDER BY userId"
      ),
      columns: await select(
        "SELECT name, color, position, is_completion_group FROM task_group WHERE projectId = ? ORDER BY position"
      ),
    };
  }

  function duplicate() {
    return createRoutedApp().request(
      jsonRequest("POST", `/projects/${sourceId}/duplicate`, { includeMembers: true })
    );
  }

  it("copies every label, member and column", async () => {
    const res = await duplicate();

    expect(res.status).toBe(201);
    const body = await res.json<{ project: { id: string }; skippedMemberIds: string[] }>();
    expect(body.skippedMemberIds).toEqual([]);

    const copied = await rowsOf(body.project.id);
    expect(copied).toEqual(await rowsOf(sourceId));
    expect(copied.labels).toHaveLength(LABEL_COUNT);
    expect(copied.members).toHaveLength(MEMBER_COUNT);
    expect(copied.columns).toHaveLength(COLUMN_COUNT);
  });

  it("leaves nothing behind when the last rows are refused", async () => {
    const countRows = () =>
      d1
        .prepare(
          `SELECT (SELECT count(*) FROM project) AS projects,
                  (SELECT count(*) FROM project_member) AS members,
                  (SELECT count(*) FROM task_group) AS columns`
        )
        .first();
    const before = await countRows();

    const res = await whileRefusing("INSERT ON label", duplicate);

    expect(res.status).toBe(500);
    expect(await countRows()).toEqual(before);
  });
});

describe("archiving a project whose webhooks cannot be removed", () => {
  let fetchSpy: ReturnType<typeof installFetchSpy>;

  beforeEach(() => {
    fetchSpy = installFetchSpy();
  });

  afterEach(() => {
    fetchSpy.restore();
  });

  it("keeps the project active, and archives it and sends project.archived on the next try", async () => {
    const archiveWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
    const projectId = await seedProject(d1, archiveWorkspaceId);
    const projectHook = await seedWebhook(d1, archiveWorkspaceId, { projectId });
    await seedWebhook(d1, archiveWorkspaceId, { events: JSON.stringify(["project.archived"]) });
    const archive = () =>
      createRoutedApp().request(
        jsonRequest("PATCH", `/projects/${projectId}`, { status: "archived" })
      );
    const readStatus = () =>
      d1.prepare("SELECT status FROM project WHERE id = ?").bind(projectId).first("status");
    const readProjectHook = () =>
      d1.prepare("SELECT id FROM webhook WHERE id = ?").bind(projectHook.id).first("id");

    const refused = await whileRefusing("DELETE ON webhook", archive);

    expect(refused.status).toBe(500);
    expect(await readStatus()).toBe("active");
    expect(await readProjectHook()).toBe(projectHook.id);
    expect(fetchSpy.calls).toHaveLength(0);

    const retried = await archive();

    expect(retried.status).toBe(200);
    expect(await readStatus()).toBe("archived");
    expect(await readProjectHook()).toBeNull();
    await vi.waitFor(() => expect(fetchSpy.calls).toHaveLength(1));
    const [, init] = fetchSpy.calls[0] as [unknown, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({
      event: "project.archived",
      data: { id: projectId, status: "archived" },
    });
  });
});
