/// <reference types="@cloudflare/workers-types" />

import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { MAX_FILTER_IDS } from "../../../shared/constants/limits";
import { generateKeyBetween } from "../../../shared/lib/fractional-index";
import {
  createTaskGroupSchema,
  workspaceTaskGroupsQuerySchema,
} from "../../../shared/schemas/task-group";
import type { AppEnv } from "../../env";
import { validateBody, validateQuery } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import taskRoutes from "../tasks/tasks.routes";
import { createTaskGroup, listTaskGroups, listWorkspaceTaskGroups } from "./task-groups.handlers";
import taskGroupRoutes from "./task-groups.routes";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let emptyProjectId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);

  workspaceId = await seedWorkspace(d1, TEST_USER.id);

  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

  projectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, TEST_USER.id, "admin");

  emptyProjectId = await seedProject(d1, workspaceId, { name: "Empty Project" });
  await seedProjectMember(d1, emptyProjectId, TEST_USER.id, "admin");
});

afterAll(async () => {
  await dispose();
});

const adminAuth = (database = d1) =>
  fakeAuth(database, TEST_USER, {
    workspaceMembership: { id: "wm-1", role: "owner" },
  });

function routesAs(auth: MiddlewareHandler<AppEnv>) {
  return new Hono<AppEnv>().use("*", auth).route("/", taskGroupRoutes);
}

describe("createTaskGroup", () => {
  it("creates a task group with auto-generated fractional-index position", async () => {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/task-groups",
      adminAuth(),
      validateBody(createTaskGroupSchema),
      createTaskGroup
    );

    const res = await app.request(
      `/projects/${projectId}/task-groups`,
      jsonRequest("POST", `/projects/${projectId}/task-groups`, {
        name: "Backlog",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ taskGroup: { name: string; position: string } }>();
    expect(body.taskGroup.name).toBe("Backlog");
    expect(body.taskGroup.position).toBeTruthy();
    expect(typeof body.taskGroup.position).toBe("string");
  });

  it("sets color when provided", async () => {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/task-groups",
      adminAuth(),
      validateBody(createTaskGroupSchema),
      createTaskGroup
    );

    const res = await app.request(
      `/projects/${projectId}/task-groups`,
      jsonRequest("POST", `/projects/${projectId}/task-groups`, {
        name: "In Progress",
        color: "#FF5733",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ taskGroup: { color: string | null } }>();
    expect(body.taskGroup.color).toBe("#FF5733");
  });

  it("sets color to null when not provided", async () => {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/task-groups",
      adminAuth(),
      validateBody(createTaskGroupSchema),
      createTaskGroup
    );

    const res = await app.request(
      `/projects/${projectId}/task-groups`,
      jsonRequest("POST", `/projects/${projectId}/task-groups`, {
        name: "No Color Group",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ taskGroup: { color: string | null } }>();
    expect(body.taskGroup.color).toBeNull();
  });

  it("returns 201 status", async () => {
    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/task-groups",
      adminAuth(),
      validateBody(createTaskGroupSchema),
      createTaskGroup
    );

    const res = await app.request(
      `/projects/${projectId}/task-groups`,
      jsonRequest("POST", `/projects/${projectId}/task-groups`, {
        name: "Status Check Group",
      })
    );

    expect(res.status).toBe(201);
    const body = await res.json<{
      taskGroup: {
        id: string;
        projectId: string;
        name: string;
        isCompletionGroup: boolean;
        createdAt: string;
        updatedAt: string;
      };
    }>();
    expect(body.taskGroup.id).toBeTruthy();
    expect(body.taskGroup.projectId).toBe(projectId);
    expect(body.taskGroup.name).toBe("Status Check Group");
    expect(body.taskGroup.createdAt).toBeTruthy();
    expect(body.taskGroup.updatedAt).toBeTruthy();
    expect(body.taskGroup.isCompletionGroup).toBe(false);
  });

  it("produces distinct positions under concurrent creates", async () => {
    const raceProjectId = await seedProject(d1, workspaceId, {
      name: "Concurrency Race Project",
    });
    await seedProjectMember(d1, raceProjectId, TEST_USER.id, "admin");

    const app = new Hono<AppEnv>();
    app.post(
      "/projects/:projectId/task-groups",
      adminAuth(),
      validateBody(createTaskGroupSchema),
      createTaskGroup
    );

    const N = 8;
    const responses = await Promise.all(
      Array.from({ length: N }, async (_, i) =>
        app.request(
          `/projects/${raceProjectId}/task-groups`,
          jsonRequest("POST", `/projects/${raceProjectId}/task-groups`, {
            name: `Race Group ${i}`,
          })
        )
      )
    );

    for (const res of responses) {
      expect(res.status).toBe(201);
    }

    const bodies = await Promise.all(
      responses.map((r) => r.json<{ taskGroup: { id: string; position: string } }>())
    );
    const positions = bodies.map((b) => b.taskGroup.position);

    expect(new Set(positions).size).toBe(N);
  });
});

describe("listTaskGroups", () => {
  it("returns task groups ordered by position ascending", async () => {
    const groupA = await seedTaskGroup(d1, emptyProjectId, {
      name: "Second",
      position: "b0",
    });
    const groupB = await seedTaskGroup(d1, emptyProjectId, {
      name: "First",
      position: "a0",
    });

    const app = new Hono<AppEnv>();
    app.get("/projects/:projectId/task-groups", adminAuth(), listTaskGroups);

    const res = await app.request(
      `/projects/${emptyProjectId}/task-groups`,
      jsonRequest("GET", `/projects/${emptyProjectId}/task-groups`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroups: { id: string; position: string }[] }>();
    expect(body.taskGroups.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < body.taskGroups.length; i++) {
      expect(body.taskGroups[i].position >= body.taskGroups[i - 1].position).toBe(true);
    }
    const firstIdx = body.taskGroups.findIndex((g) => g.id === groupB);
    const secondIdx = body.taskGroups.findIndex((g) => g.id === groupA);
    expect(firstIdx).toBeLessThan(secondIdx);
  });

  it("includes taskCount for each group", async () => {
    const countProjectId = await seedProject(d1, workspaceId, {
      name: "Count Project",
    });
    await seedProjectMember(d1, countProjectId, TEST_USER.id, "admin");

    const groupId = await seedTaskGroup(d1, countProjectId, {
      name: "Tasks Here",
      position: "a0",
    });
    await seedTask(d1, countProjectId, groupId, { title: "Task 1" });
    await seedTask(d1, countProjectId, groupId, { title: "Task 2" });
    await seedTask(d1, countProjectId, groupId, { title: "Task 3" });

    const emptyGroupId = await seedTaskGroup(d1, countProjectId, {
      name: "No Tasks",
      position: "b0",
    });

    const app = new Hono<AppEnv>();
    app.get("/projects/:projectId/task-groups", adminAuth(), listTaskGroups);

    const res = await app.request(
      `/projects/${countProjectId}/task-groups`,
      jsonRequest("GET", `/projects/${countProjectId}/task-groups`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroups: { id: string; taskCount: number }[] }>();

    const withTasks = body.taskGroups.find((g) => g.id === groupId);
    const withoutTasks = body.taskGroups.find((g) => g.id === emptyGroupId);
    expect(withTasks?.taskCount).toBe(3);
    expect(withoutTasks?.taskCount).toBe(0);
  });

  it("returns empty array for project with no groups", async () => {
    const bareProjectId = await seedProject(d1, workspaceId, {
      name: "Bare Project",
    });
    await seedProjectMember(d1, bareProjectId, TEST_USER.id, "admin");

    const app = new Hono<AppEnv>();
    app.get("/projects/:projectId/task-groups", adminAuth(), listTaskGroups);

    const res = await app.request(
      `/projects/${bareProjectId}/task-groups`,
      jsonRequest("GET", `/projects/${bareProjectId}/task-groups`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroups: unknown[] }>();
    expect(body.taskGroups).toEqual([]);
  });
});

describe("listWorkspaceTaskGroups", () => {
  function wsApp(user: typeof TEST_USER | typeof TEST_USER_2, role: "owner" | "admin" | "member") {
    const app = new Hono<AppEnv>();
    app.get(
      "/workspaces/:workspaceId/task-groups",
      fakeAuth(d1, user, { workspaceMembership: { id: "wm-fake", role } }),
      validateQuery(workspaceTaskGroupsQuerySchema),
      listWorkspaceTaskGroups
    );
    return app;
  }

  it("returns task groups across multiple projects with project names", async () => {
    const otherProjectId = await seedProject(d1, workspaceId, {
      name: "WS TG Other",
    });
    await seedProjectMember(d1, otherProjectId, TEST_USER.id, "admin");
    const g1 = await seedTaskGroup(d1, projectId, {
      name: "Primary Todo",
      position: "m0",
    });
    const g2 = await seedTaskGroup(d1, otherProjectId, {
      name: "Other Todo",
      position: "m0",
    });

    const app = wsApp(TEST_USER, "owner");
    const res = await app.request(
      `/workspaces/${workspaceId}/task-groups?projectIds=${projectId},${otherProjectId}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      taskGroups: Array<{ id: string; projectId: string; projectName: string }>;
    }>();

    const returnedIds = body.taskGroups.map((g) => g.id);
    expect(returnedIds).toContain(g1);
    expect(returnedIds).toContain(g2);

    for (const g of body.taskGroups) {
      expect(g.projectName.length).toBeGreaterThan(0);
    }
  });

  it("silently drops projects the caller cannot see for non-elevated members", async () => {
    const app = wsApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${workspaceId}/task-groups?projectIds=${projectId}`);

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroups: unknown[] }>();
    expect(body.taskGroups).toEqual([]);
  });

  it("keeps a member's visible groups when they ask for every project of a large workspace", async () => {
    const memberProjectId = await seedProject(d1, workspaceId, { name: "WS TG Member" });
    await seedProjectMember(d1, memberProjectId, TEST_USER_2.id, "viewer");
    const visibleGroupId = await seedTaskGroup(d1, memberProjectId, { name: "Visible" });
    const others = Array.from({ length: MAX_FILTER_IDS - 2 }, () => crypto.randomUUID());
    const requested = [projectId, memberProjectId, ...others].join(",");

    const res = await wsApp(TEST_USER_2, "member").request(
      `/workspaces/${workspaceId}/task-groups?projectIds=${requested}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroups: Array<{ id: string }> }>();
    expect(body.taskGroups.map((g) => g.id)).toEqual([visibleGroupId]);
  });

  it("returns 400 when projectIds is missing", async () => {
    const app = wsApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${workspaceId}/task-groups`);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });
});

describe("updateTaskGroup", () => {
  let updateGroupId: string;

  beforeAll(async () => {
    updateGroupId = await seedTaskGroup(d1, projectId, {
      name: "Original Name",
      position: "u0",
    });
  });

  it("updates name", async () => {
    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${updateGroupId}`,
      jsonRequest("PATCH", `/task-groups/${updateGroupId}`, {
        name: "Updated Name",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroup: { name: string } }>();
    expect(body.taskGroup.name).toBe("Updated Name");
  });

  it("updates color", async () => {
    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${updateGroupId}`,
      jsonRequest("PATCH", `/task-groups/${updateGroupId}`, {
        color: "#00FF00",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroup: { color: string | null } }>();
    expect(body.taskGroup.color).toBe("#00FF00");
  });

  it("updates isCompletionGroup flag", async () => {
    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${updateGroupId}`,
      jsonRequest("PATCH", `/task-groups/${updateGroupId}`, {
        isCompletionGroup: true,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroup: { isCompletionGroup: boolean | number } }>();
    expect(body.taskGroup.isCompletionGroup).toBeTruthy();
  });

  it("returns 404 when task group does not exist", async () => {
    const app = routesAs(adminAuth());

    const fakeId = crypto.randomUUID();
    const res = await app.request(
      `/task-groups/${fakeId}`,
      jsonRequest("PATCH", `/task-groups/${fakeId}`, {
        name: "Ghost",
      })
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/not found/i);
  });
});

describe("deleteTaskGroup", () => {
  let deleteGroupId: string;
  let targetGroupId: string;
  beforeAll(async () => {
    deleteGroupId = await seedTaskGroup(d1, projectId, {
      name: "Delete Me",
      position: "d0",
    });
    targetGroupId = await seedTaskGroup(d1, projectId, {
      name: "Reassign Target",
      position: "d1",
    });
    await seedTask(d1, projectId, deleteGroupId, {
      title: "Task To Reassign",
    });
  });

  it("deletes group and reassigns tasks to target group", async () => {
    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${deleteGroupId}?targetGroupId=${targetGroupId}`,
      jsonRequest("DELETE", `/task-groups/${deleteGroupId}?targetGroupId=${targetGroupId}`)
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const listApp = new Hono<AppEnv>();
    listApp.get("/projects/:projectId/task-groups", adminAuth(), listTaskGroups);
    const listRes = await listApp.request(
      `/projects/${projectId}/task-groups`,
      jsonRequest("GET", `/projects/${projectId}/task-groups`)
    );
    const listBody = await listRes.json<{ taskGroups: { id: string; taskCount: number }[] }>();
    expect(listBody.taskGroups.find((g) => g.id === deleteGroupId)).toBeUndefined();
    const target = listBody.taskGroups.find((g) => g.id === targetGroupId);
    expect(target).toBeDefined();
    expect(target!.taskCount).toBeGreaterThanOrEqual(1);
  });

  it("returns 400 when targetGroupId query param is missing", async () => {
    const groupId = await seedTaskGroup(d1, projectId, {
      name: "No Target Param",
      position: "d2",
    });

    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${groupId}`,
      jsonRequest("DELETE", `/task-groups/${groupId}`)
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/targetGroupId/i);
  });

  it("returns 400 when targetGroupId equals the group being deleted", async () => {
    const groupId = await seedTaskGroup(d1, projectId, {
      name: "Self Target",
      position: "d3",
    });

    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${groupId}?targetGroupId=${groupId}`,
      jsonRequest("DELETE", `/task-groups/${groupId}?targetGroupId=${groupId}`)
    );

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/different/i);
  });

  it("returns 404 when target group does not exist", async () => {
    const groupId = await seedTaskGroup(d1, projectId, {
      name: "Good Source",
      position: "d4",
    });
    const fakeTargetId = crypto.randomUUID();

    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${groupId}?targetGroupId=${fakeTargetId}`,
      jsonRequest("DELETE", `/task-groups/${groupId}?targetGroupId=${fakeTargetId}`)
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/target group not found/i);
  });

  it("returns 404 when target group is in a different project", async () => {
    const otherProjectId = await seedProject(d1, workspaceId, {
      name: "Other Project",
    });
    await seedProjectMember(d1, otherProjectId, TEST_USER.id, "admin");
    const otherGroupId = await seedTaskGroup(d1, otherProjectId, {
      name: "Wrong Project Group",
      position: "a0",
    });

    const groupId = await seedTaskGroup(d1, projectId, {
      name: "Cross Project Source",
      position: "d5",
    });

    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${groupId}?targetGroupId=${otherGroupId}`,
      jsonRequest("DELETE", `/task-groups/${groupId}?targetGroupId=${otherGroupId}`)
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/target group not found/i);
  });

  it("returns 404 when task group does not exist", async () => {
    const validTarget = await seedTaskGroup(d1, projectId, {
      name: "Valid Target For 404",
      position: "d6",
    });
    const fakeId = crypto.randomUUID();

    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${fakeId}?targetGroupId=${validTarget}`,
      jsonRequest("DELETE", `/task-groups/${fakeId}?targetGroupId=${validTarget}`)
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/not found/i);
  });
});

describe("deleteTaskGroup into a column that already has tasks", () => {
  interface StoredTask {
    id: string;
    position: string;
    completed: number;
  }

  let boardId: string;

  beforeEach(async () => {
    boardId = await seedProject(d1, workspaceId, { name: "Column deletion" });
    await seedProjectMember(d1, boardId, TEST_USER.id, "admin");
  });

  function appendedPositions(count: number): string[] {
    const positions: string[] = [];
    for (let i = 0; i < count; i++) {
      positions.push(generateKeyBetween(positions.at(-1) ?? null, null));
    }
    return positions;
  }

  async function seedColumn(positions: string[], opts?: { completed?: boolean }) {
    const id = await seedTaskGroup(d1, boardId);
    const rows = positions.map((position) => ({ id: crypto.randomUUID() as string, position }));
    await d1
      .prepare(
        `INSERT INTO task (id, projectId, taskGroupId, title, completed, position, createdAt, updatedAt)
         SELECT value ->> 'id', ?, ?, 'Seeded', ?, value ->> 'position', 1735689600, 1735689600
         FROM json_each(?)`
      )
      .bind(boardId, id, opts?.completed ? 1 : 0, JSON.stringify(rows))
      .run();
    const taskIds = rows.map((row) => row.id);
    return { id, taskIds };
  }

  async function tasksIn(groupId: string): Promise<StoredTask[]> {
    const { results } = await d1
      .prepare("SELECT id, position, completed FROM task WHERE taskGroupId = ? ORDER BY position")
      .bind(groupId)
      .all<StoredTask>();
    return results;
  }

  async function columnExists(groupId: string): Promise<boolean> {
    const row = await d1.prepare("SELECT id FROM task_group WHERE id = ?").bind(groupId).first();
    return row !== null;
  }

  function d1RunningBeforeFirstBatch(write: () => Promise<void>): D1Database {
    let written = false;
    return new Proxy(d1, {
      get(database, property) {
        if (property === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            if (!written) {
              written = true;
              await write();
            }
            return database.batch(statements);
          };
        }
        const value: unknown = Reflect.get(database, property);
        const bound: unknown = typeof value === "function" ? value.bind(database) : value;
        return bound;
      },
    });
  }

  const ids = (tasks: StoredTask[]) => tasks.map((t) => t.id);

  const boardApp = () => routesAs(adminAuth()).route("/", taskRoutes);

  const deleteInto = async (sourceId: string, targetId: string) =>
    boardApp().request(jsonRequest("DELETE", `/task-groups/${sourceId}?targetGroupId=${targetId}`));

  const createTaskIn = async (taskGroupId: string, title: string) =>
    boardApp().request(jsonRequest("POST", `/projects/${boardId}/tasks`, { title, taskGroupId }));

  const moveTaskTo = async (taskGroupId: string, taskId: string, position: string) =>
    boardApp().request(jsonRequest("PATCH", `/tasks/${taskId}/move`, { taskGroupId, position }));

  it("puts moved tasks after the existing ones in their old order when positions clash", async () => {
    const source = await seedColumn(["a0", "a1", "aV"]);
    const target = await seedColumn(["a0", "a1", "aV"]);

    const res = await deleteInto(source.id, target.id);

    expect(res.status).toBe(200);
    expect(ids(await tasksIn(target.id))).toEqual([...target.taskIds, ...source.taskIds]);
    expect(await columnExists(source.id)).toBe(false);
  });

  it("puts moved tasks last even when their old positions sorted before the existing ones", async () => {
    const source = await seedColumn(["a1", "a2"]);
    const target = await seedColumn(["m0", "z"]);

    const res = await deleteInto(source.id, target.id);

    expect(res.status).toBe(200);
    expect(ids(await tasksIn(target.id))).toEqual([...target.taskIds, ...source.taskIds]);
  });

  it("moves 500 tasks into a column of 500 and leaves room to drag and append", async () => {
    const positions = appendedPositions(500);
    const source = await seedColumn(positions);
    const target = await seedColumn(positions);

    const res = await deleteInto(source.id, target.id);

    expect(res.status).toBe(200);
    const merged = await tasksIn(target.id);
    expect(ids(merged)).toEqual([...target.taskIds, ...source.taskIds]);

    for (let i = target.taskIds.length; i < merged.length; i++) {
      const [before, after] = [merged[i - 1].position, merged[i].position];
      const between = generateKeyBetween(before, after);
      expect(between > before && between < after).toBe(true);
    }

    const created = await createTaskIn(target.id, "Appended");
    expect(created.status).toBe(201);
    const { task } = await created.json<{ task: { id: string } }>();
    expect((await tasksIn(target.id)).at(-1)?.id).toBe(task.id);
  });

  it("keeps each moved task's completion state", async () => {
    const done = await seedColumn(["a0", "a1"], { completed: true });
    const open = await seedColumn(["a0"]);

    const res = await deleteInto(done.id, open.id);

    expect(res.status).toBe(200);
    expect((await tasksIn(open.id)).map((t) => t.completed)).toEqual([0, 1, 1]);
  });

  it("leaves both columns as they were when the deletion fails", async () => {
    const source = await seedColumn(["a0", "a1"]);
    const target = await seedColumn(["a0", "a1"]);
    const before = [await tasksIn(source.id), await tasksIn(target.id)];
    await d1.exec(
      `CREATE TRIGGER refuse_column_delete BEFORE DELETE ON task_group WHEN old.id = '${source.id}' BEGIN SELECT RAISE(ABORT, 'refused by test'); END`
    );

    const res = await deleteInto(source.id, target.id);
    await d1.exec("DROP TRIGGER refuse_column_delete");

    expect(res.status).toBe(500);
    expect([await tasksIn(source.id), await tasksIn(target.id)]).toEqual(before);
    expect(await columnExists(source.id)).toBe(true);
  });

  it("keeps an empty column when the target is missing or in another project", async () => {
    const source = await seedColumn([]);
    const otherProject = await seedProject(d1, workspaceId, { name: "Another board" });
    const foreignColumn = await seedTaskGroup(d1, otherProject);

    for (const targetId of [crypto.randomUUID(), foreignColumn]) {
      const res = await deleteInto(source.id, targetId);
      expect(res.status).toBe(404);
      expect(await columnExists(source.id)).toBe(true);
    }
  });

  it("keeps every task created in or moved to either column while the deletion runs", async () => {
    const source = await seedColumn(["a0", "a1"]);
    const target = await seedColumn(["a0", "a1"]);
    const elsewhere = await seedColumn(["a0", "a1", "a2", "a3"]);
    const [toSource, toTarget] = [elsewhere.taskIds.slice(0, 2), elsewhere.taskIds.slice(2)];

    const createThreeIn = async (groupId: string) =>
      Promise.all(Array.from({ length: 3 }, async (_, i) => createTaskIn(groupId, `Task ${i}`)));
    const moveAllTo = async (groupId: string, taskIds: string[]) =>
      Promise.all(taskIds.map(async (taskId) => moveTaskTo(groupId, taskId, "a0")));
    const [deletion, createdInSource, createdInTarget, , movedToTarget] = await Promise.all([
      deleteInto(source.id, target.id),
      createThreeIn(source.id),
      createThreeIn(target.id),
      moveAllTo(source.id, toSource),
      moveAllTo(target.id, toTarget),
    ]);

    expect(deletion.status).toBe(200);
    expect(createdInTarget.map((res) => res.status)).toEqual(Array(3).fill(201));
    expect(movedToTarget.map((res) => res.status)).toEqual([200, 200]);
    const createdIds = await Promise.all(
      [...createdInSource, ...createdInTarget]
        .filter((res) => res.status === 201)
        .map(async (res) => (await res.json<{ task: { id: string } }>()).task.id)
    );
    const { results: onBoard } = await d1
      .prepare("SELECT id FROM task WHERE projectId = ?")
      .bind(boardId)
      .all<{ id: string }>();
    expect(onBoard.map((t) => t.id).sort()).toEqual(
      [...source.taskIds, ...target.taskIds, ...elsewhere.taskIds, ...createdIds].sort()
    );
    expect(await tasksIn(source.id)).toEqual([]);
    expect(ids(await tasksIn(target.id))).toEqual(
      expect.arrayContaining([...source.taskIds, ...target.taskIds, ...toTarget, ...createdIds])
    );
  });

  it("takes along tasks that arrive in either column just before the deletion commits", async () => {
    const source = await seedColumn(["a0", "a1"]);
    const target = await seedColumn(["a0", "a1"]);
    const elsewhere = await seedColumn(["a0", "a1"]);
    const [movedToSource, movedToTarget] = elsewhere.taskIds;
    const createdId = async (groupId: string) =>
      (await (await createTaskIn(groupId, "Late")).json<{ task: { id: string } }>()).task.id;

    const late: Record<"source" | "target", string[]> = { source: [], target: [] };
    const res = await routesAs(
      adminAuth(
        d1RunningBeforeFirstBatch(async () => {
          await moveTaskTo(source.id, movedToSource, "z");
          await moveTaskTo(target.id, movedToTarget, "z");
          late.source = [movedToSource, await createdId(source.id)];
          late.target = [movedToTarget, await createdId(target.id)];
        })
      )
    ).request(jsonRequest("DELETE", `/task-groups/${source.id}?targetGroupId=${target.id}`));

    expect(res.status).toBe(200);
    expect(late.source).toHaveLength(2);
    expect(ids(await tasksIn(target.id))).toEqual([
      ...target.taskIds,
      ...late.target,
      ...source.taskIds,
      ...late.source,
    ]);
  });

  it("merges two columns deleted into the same target at once", async () => {
    const first = await seedColumn(["a0", "a1"]);
    const second = await seedColumn(["a0", "a1"]);
    const target = await seedColumn(["a0", "a1"]);

    const responses = await Promise.all([
      deleteInto(first.id, target.id),
      deleteInto(second.id, target.id),
    ]);

    expect(responses.map((res) => res.status)).toEqual([200, 200]);
    const merged = ids(await tasksIn(target.id));
    expect(merged.slice(0, 2)).toEqual(target.taskIds);
    expect(merged.slice(2).sort()).toEqual([...first.taskIds, ...second.taskIds].sort());
    for (const { taskIds } of [first, second]) {
      expect(merged.filter((id) => taskIds.includes(id))).toEqual(taskIds);
    }
  });

  it("deletes only one of two columns deleted into each other at once", async () => {
    const left = await seedColumn(["a0", "a1"]);
    const right = await seedColumn(["a0", "a1"]);

    const responses = await Promise.all([
      deleteInto(left.id, right.id),
      deleteInto(right.id, left.id),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([200, 404]);
    const survivors = [...(await tasksIn(left.id)), ...(await tasksIn(right.id))];
    expect(ids(survivors).sort()).toEqual([...left.taskIds, ...right.taskIds].sort());
  });
});

describe("reorderTaskGroup", () => {
  let reorderGroupId: string;

  beforeAll(async () => {
    reorderGroupId = await seedTaskGroup(d1, projectId, {
      name: "Reorder Me",
      position: "r0",
    });
  });

  it("updates position to provided value", async () => {
    const app = routesAs(adminAuth());

    const res = await app.request(
      `/task-groups/${reorderGroupId}/reorder`,
      jsonRequest("PATCH", `/task-groups/${reorderGroupId}/reorder`, {
        position: "zz0",
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ taskGroup: { id: string; position: string } }>();
    expect(body.taskGroup.id).toBe(reorderGroupId);
    expect(body.taskGroup.position).toBe("zz0");
  });

  it("returns 404 when task group does not exist", async () => {
    const app = routesAs(adminAuth());

    const fakeId = crypto.randomUUID();
    const res = await app.request(
      `/task-groups/${fakeId}/reorder`,
      jsonRequest("PATCH", `/task-groups/${fakeId}/reorder`, {
        position: "z0",
      })
    );

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toMatch(/not found/i);
  });

  it("lands a stale position that collides just after it instead of failing", async () => {
    const ownProject = await seedProject(d1, workspaceId, { name: "Reorder collisions" });
    await seedProjectMember(d1, ownProject, TEST_USER.id, "admin");
    await seedTaskGroup(d1, ownProject, { position: "a0" });
    await seedTaskGroup(d1, ownProject, { position: "a1" });
    const movers = [
      await seedTaskGroup(d1, ownProject, { position: "a2" }),
      await seedTaskGroup(d1, ownProject, { position: "a3" }),
    ];

    const app = routesAs(adminAuth());

    const positions: string[] = [];
    for (const id of movers) {
      const res = await app.request(
        jsonRequest("PATCH", `/task-groups/${id}/reorder`, { position: "a0" })
      );
      expect(res.status).toBe(200);
      positions.push((await res.json<{ taskGroup: { position: string } }>()).taskGroup.position);
    }

    expect(new Set(positions).size).toBe(2);
    for (const position of positions) {
      expect(position > "a0" && position < "a1").toBe(true);
    }
  });
});
