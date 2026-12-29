/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  myTasksQuerySchema,
  upcomingTasksQuerySchema,
  workspaceActivityQuerySchema,
} from "../../../shared/schemas/dashboard";
import type { AppEnv } from "../../env";
import { validateQuery } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  seedLabel,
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
import {
  myTasks,
  projectActivity,
  projectDashboard,
  upcomingTasks,
  workspaceActivity,
  workspaceDashboard,
} from "./dashboard.handlers";

let d1: D1Database;
let dispose: () => Promise<void>;

const WORKSPACE_ID = "ws-dashboard-test";
const PROJECT_A_ID = "proj-a-dashboard";
const PROJECT_B_ID = "proj-b-dashboard";
const GROUP_TODO_A = "group-todo-a";
const GROUP_DONE_A = "group-done-a";
const GROUP_TODO_B = "group-todo-b";

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);

  await seedWorkspace(d1, TEST_USER.id, {
    id: WORKSPACE_ID,
    name: "Dashboard WS",
    slug: "dashboard-ws",
  });

  await seedWorkspaceMember(d1, WORKSPACE_ID, TEST_USER_2.id, "member");

  await seedProject(d1, WORKSPACE_ID, { id: PROJECT_A_ID, name: "Project Alpha", budget: 50000 });
  await seedProjectMember(d1, PROJECT_A_ID, TEST_USER.id, "admin");
  await seedProjectMember(d1, PROJECT_A_ID, TEST_USER_2.id, "member");

  await seedProject(d1, WORKSPACE_ID, { id: PROJECT_B_ID, name: "Project Beta" });
  await seedProjectMember(d1, PROJECT_B_ID, TEST_USER.id, "admin");

  await seedTaskGroup(d1, PROJECT_A_ID, { id: GROUP_TODO_A, name: "To Do", position: "a0" });
  await seedTaskGroup(d1, PROJECT_A_ID, {
    id: GROUP_DONE_A,
    name: "Done",
    isCompletionGroup: true,
    position: "a1",
  });
  await seedTaskGroup(d1, PROJECT_B_ID, { id: GROUP_TODO_B, name: "Backlog", position: "a0" });

  await seedTask(d1, PROJECT_A_ID, GROUP_TODO_A, {
    id: "task-a1",
    title: "Task A1",
    assigneeId: TEST_USER.id,
    dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    position: "a0",
  });
  await seedTask(d1, PROJECT_A_ID, GROUP_TODO_A, {
    id: "task-a2",
    title: "Task A2",
    assigneeId: TEST_USER_2.id,
    dueDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
    position: "a1",
  });
  await seedTask(d1, PROJECT_A_ID, GROUP_DONE_A, {
    id: "task-a3",
    title: "Task A3 (completed)",
    completed: true,
    assigneeId: TEST_USER.id,
    position: "a2",
  });

  await seedTask(d1, PROJECT_A_ID, GROUP_TODO_A, {
    id: "task-a-overdue1",
    title: "Overdue Task 1",
    assigneeId: TEST_USER.id,
    priority: "urgent",
    dueDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    position: "a3",
  });
  await seedTask(d1, PROJECT_A_ID, GROUP_TODO_A, {
    id: "task-a-overdue2",
    title: "Overdue Task 2",
    priority: "high",
    dueDate: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    position: "a4",
  });
  await seedTask(d1, PROJECT_A_ID, GROUP_DONE_A, {
    id: "task-a-overdue-completed",
    title: "Overdue but completed",
    completed: true,
    dueDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    position: "a5",
  });

  await seedTask(d1, PROJECT_A_ID, GROUP_TODO_A, {
    id: "task-a-medium",
    title: "Medium priority task",
    priority: "medium",
    position: "a6",
  });

  await seedTask(d1, PROJECT_B_ID, GROUP_TODO_B, {
    id: "task-b1",
    title: "Task B1",
    assigneeId: TEST_USER.id,
    dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
    position: "a0",
  });
  await seedTask(d1, PROJECT_B_ID, GROUP_TODO_B, {
    id: "task-b2",
    title: "Task B2",
    position: "a1",
  });

  const { createDb } = await import("../../../db");
  const { taskActivity: taskActivityTable } = await import("../../../db/schema/task");
  const db = createDb(d1);
  const activityRecords = [
    {
      id: "act-1",
      taskId: "task-a1",
      actorId: TEST_USER.id,
      action: "created",
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
    },
    {
      id: "act-2",
      taskId: "task-a2",
      actorId: TEST_USER_2.id,
      action: "assigned",
      newValue: TEST_USER_2.id,
      createdAt: new Date(Date.now() - 30 * 60 * 1000),
    },
    {
      id: "act-3",
      taskId: "task-a1",
      actorId: TEST_USER.id,
      action: "priority_changed",
      field: "priority",
      oldValue: "none",
      newValue: "high",
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
    },
    {
      id: "act-b1",
      taskId: "task-b1",
      actorId: TEST_USER.id,
      action: "created",
      createdAt: new Date(Date.now() - 5 * 60 * 1000),
    },
  ];
  for (const rec of activityRecords) {
    await db.insert(taskActivityTable).values({
      id: rec.id,
      taskId: rec.taskId,
      actorId: rec.actorId,
      action: rec.action,
      field: rec.field ?? null,
      oldValue: rec.oldValue ?? null,
      newValue: rec.newValue ?? null,
      createdAt: rec.createdAt,
    });
  }

  await d1.prepare("UPDATE task SET cost = ? WHERE id = ?").bind(5000, "task-a1").run();
  await d1.prepare("UPDATE task SET cost = ? WHERE id = ?").bind(15000, "task-a2").run();
  await d1.prepare("UPDATE task SET cost = ? WHERE id = ?").bind(10000, "task-a3").run();
});

afterAll(async () => {
  await dispose();
});

function workspaceApp(
  user: typeof TEST_USER | typeof TEST_USER_2,
  role: "owner" | "admin" | "member"
) {
  const app = new Hono<AppEnv>();
  app.use("/*", fakeAuth(d1, user, { workspaceMembership: { id: "wm-fake", role } }));
  app.get("/workspaces/:workspaceId/dashboard", workspaceDashboard);
  app.get(
    "/workspaces/:workspaceId/dashboard/my-tasks",
    validateQuery(myTasksQuerySchema),
    myTasks
  );
  app.get(
    "/workspaces/:workspaceId/dashboard/upcoming",
    validateQuery(upcomingTasksQuerySchema),
    upcomingTasks
  );
  app.get(
    "/workspaces/:workspaceId/activity",
    validateQuery(workspaceActivityQuerySchema),
    workspaceActivity
  );
  return app;
}

function projectApp(
  user: typeof TEST_USER | typeof TEST_USER_2 = TEST_USER,
  projectId: string = PROJECT_A_ID
) {
  const app = new Hono<AppEnv>();
  app.use(
    "/*",
    fakeAuth(d1, user, {
      projectAccess: { role: "admin", source: "workspace" },
      currentProject: { id: projectId, workspaceId: WORKSPACE_ID },
    })
  );
  app.get("/projects/:projectId/dashboard", projectDashboard);
  app.get("/projects/:projectId/activity", projectActivity);
  return app;
}

describe("workspaceDashboard", () => {
  it("returns all projects with task counts for an owner (elevated)", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      projects: Array<{
        id: string;
        name: string;
        taskCounts: { active: number; completed: number; total: number };
        memberCount: number;
      }>;
      taskCounts: { activeCount: number; completedCount: number; totalCount: number };
      priorityBreakdown: Array<{ priority: string; count: number }>;
      tasksPerMember: Array<{ id: string; name: string; image: string | null; count: number }>;
      overdueTasks: Array<{ id: string; title: string; projectName: string }>;
    }>();

    expect(body.projects).toHaveLength(2);

    const projA = body.projects.find((p) => p.id === PROJECT_A_ID);
    const projB = body.projects.find((p) => p.id === PROJECT_B_ID);

    expect(projA).toBeDefined();
    expect(projA!.name).toBe("Project Alpha");
    expect(projA!.taskCounts).toEqual({ active: 5, completed: 2, total: 7 });
    expect(projA!.memberCount).toBe(2);

    expect(projB).toBeDefined();
    expect(projB!.name).toBe("Project Beta");
    expect(projB!.taskCounts).toEqual({ active: 2, completed: 0, total: 2 });
    expect(projB!.memberCount).toBe(1);

    expect(body.taskCounts.activeCount).toBe(7);
    expect(body.taskCounts.completedCount).toBe(2);
    expect(body.taskCounts.totalCount).toBe(9);

    const priorityMap = new Map(body.priorityBreakdown.map((p) => [p.priority, p.count]));
    expect(priorityMap.get("urgent")).toBe(1);
    expect(priorityMap.get("high")).toBe(1);
    expect(priorityMap.get("medium")).toBe(1);
    const totalPriority = body.priorityBreakdown.reduce((s, p) => s + p.count, 0);
    expect(totalPriority).toBe(7);

    expect(body.tasksPerMember.length).toBeGreaterThanOrEqual(1);
    const user1Workload = body.tasksPerMember.find((m) => m.id === TEST_USER.id);
    expect(user1Workload).toBeDefined();
    expect(user1Workload!.count).toBeGreaterThanOrEqual(1);

    const overdueIds = body.overdueTasks.map((t) => t.id);
    expect(overdueIds).toContain("task-a-overdue1");
    expect(overdueIds).toContain("task-a-overdue2");
    expect(overdueIds).not.toContain("task-a-overdue-completed");
    expect(body.overdueTasks[0].projectName).toBe("Project Alpha");
  });

  it("scopes projects to the given workspace (empty workspace)", async () => {
    const emptyWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Empty WS",
      slug: "empty-ws",
    });
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${emptyWsId}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{ projects: Array<{ id: string }> }>();
    expect(body.projects).toHaveLength(0);
  });

  it("non-elevated member only sees projects they belong to", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      projects: Array<{ id: string; name: string }>;
      taskCounts: { activeCount: number; completedCount: number; totalCount: number };
      overdueTasks: Array<{ id: string; projectId: string }>;
      tasksPerMember: Array<{ id: string }>;
    }>();

    expect(body.projects).toHaveLength(1);
    expect(body.projects[0].id).toBe(PROJECT_A_ID);
    expect(body.projects[0].name).toBe("Project Alpha");

    expect(body.taskCounts.activeCount).toBe(5);
    expect(body.taskCounts.completedCount).toBe(2);
    expect(body.taskCounts.totalCount).toBe(7);

    for (const t of body.overdueTasks) {
      expect(t.projectId).toBe(PROJECT_A_ID);
    }
  });

  it("admin sees all projects (elevated)", async () => {
    const app = workspaceApp(TEST_USER, "admin");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{ projects: Array<{ id: string }> }>();
    expect(body.projects).toHaveLength(2);
  });

  it("returns cost aggregation across all projects", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      costAggregation: {
        totalCost: number;
        completedCost: number;
        activeCost: number;
        tasksWithCost: number;
      };
    }>();

    expect(body.costAggregation).toBeDefined();
    expect(body.costAggregation.totalCost).toBe(30000);
    expect(body.costAggregation.completedCost).toBe(10000);
    expect(body.costAggregation.activeCost).toBe(20000);
    expect(body.costAggregation.tasksWithCost).toBe(3);
  });

  it("non-elevated member cost aggregation respects project visibility", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      costAggregation: { totalCost: number; tasksWithCost: number };
    }>();

    expect(body.costAggregation.totalCost).toBe(30000);
    expect(body.costAggregation.tasksWithCost).toBe(3);
  });
});

describe("myTasks", () => {
  it("returns tasks assigned to the current user", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks`);

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string; projectName: string }> }>();

    const ids = body.tasks.map((t) => t.id);
    expect(ids).toContain("task-a1");
    expect(ids).toContain("task-b1");
    expect(ids).not.toContain("task-a3");

    const a1 = body.tasks.find((t) => t.id === "task-a1");
    expect(a1!.projectName).toBe("Project Alpha");
  });

  it("returns tasks assigned to TEST_USER_2", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks`);

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();

    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0].id).toBe("task-a2");
  });

  it("respects the 'week' period filter", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?period=week`);

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();

    const ids = body.tasks.map((t) => t.id);
    expect(ids).toContain("task-a1");
    expect(ids).toContain("task-b1");
  });

  it("period=week excludes tasks beyond 7 days", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?period=week`);

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();

    expect(body.tasks).toHaveLength(0);
  });

  it("period=fortnight includes tasks within 14 days", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?period=fortnight`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();

    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0].id).toBe("task-a2");
  });

  it("paginates with limit and cursor", async () => {
    const app = workspaceApp(TEST_USER, "owner");

    const res1 = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?limit=2`);

    expect(res1.status).toBe(200);
    const body1 = await res1.json<{ tasks: Array<{ id: string }>; nextCursor: string | null }>();

    expect(body1.tasks).toHaveLength(2);
    expect(body1.nextCursor).not.toBeNull();

    const res2 = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`
    );

    expect(res2.status).toBe(200);
    const body2 = await res2.json<{ tasks: Array<{ id: string }>; nextCursor: string | null }>();

    expect(body2.tasks).toHaveLength(1);
    expect(body2.tasks[0].id).not.toBe(body1.tasks[0].id);
    expect(body2.tasks[0].id).not.toBe(body1.tasks[1].id);
  });

  it("returns 400 for invalid period value", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?period=invalid`);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });

  it("filters by projectIds (restricts to listed projects)", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?projectIds=${PROJECT_A_ID}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      tasks: Array<{ id: string; projectId: string }>;
    }>();

    const ids = body.tasks.map((t) => t.id);
    expect(ids).toContain("task-a1");
    expect(ids).toContain("task-a-overdue1");
    expect(ids).not.toContain("task-b1");
    for (const t of body.tasks) {
      expect(t.projectId).toBe(PROJECT_A_ID);
    }
  });

  it("filters by taskGroupIds (restricts to listed columns)", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?taskGroupIds=${GROUP_TODO_B}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      tasks: Array<{ id: string; taskGroupId: string }>;
    }>();

    const ids = body.tasks.map((t) => t.id);
    expect(ids).toEqual(["task-b1"]);
    expect(body.tasks[0].taskGroupId).toBe(GROUP_TODO_B);
  });

  it("combines projectIds and taskGroupIds filters (AND semantics)", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?projectIds=${PROJECT_A_ID}&taskGroupIds=${GROUP_TODO_A}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      tasks: Array<{ id: string; projectId: string; taskGroupId: string }>;
    }>();

    for (const t of body.tasks) {
      expect(t.projectId).toBe(PROJECT_A_ID);
      expect(t.taskGroupId).toBe(GROUP_TODO_A);
    }
    const ids = body.tasks.map((t) => t.id);
    expect(ids).toContain("task-a1");
    expect(ids).toContain("task-a-overdue1");
  });

  it("combines period with project/taskGroup filters", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?period=week&projectIds=${PROJECT_A_ID}&taskGroupIds=${GROUP_TODO_A}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();
    const ids = body.tasks.map((t) => t.id);

    expect(ids).toContain("task-a1");
    expect(ids).not.toContain("task-b1");
  });

  it("paginates correctly under project/taskGroup filters", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const page1 = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?projectIds=${PROJECT_A_ID}&taskGroupIds=${GROUP_TODO_A}&limit=1`
    );
    expect(page1.status).toBe(200);
    const body1 = await page1.json<{
      tasks: Array<{ id: string }>;
      nextCursor: string | null;
    }>();
    expect(body1.tasks).toHaveLength(1);
    expect(body1.nextCursor).not.toBeNull();

    const page2 = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?projectIds=${PROJECT_A_ID}&taskGroupIds=${GROUP_TODO_A}&limit=1&cursor=${encodeURIComponent(body1.nextCursor!)}`
    );
    expect(page2.status).toBe(200);
    const body2 = await page2.json<{ tasks: Array<{ id: string }> }>();
    expect(body2.tasks).toHaveLength(1);
    expect(body2.tasks[0].id).not.toBe(body1.tasks[0].id);
  });

  it("accepts every id list at its largest size", async () => {
    const padded = (id: string, size: number) =>
      [...Array.from({ length: size - 1 }, () => crypto.randomUUID()), id].join(",");
    const query = new URLSearchParams({
      projectIds: padded(PROJECT_B_ID, 100),
      taskGroupIds: padded(GROUP_TODO_B, 100),
      priority: Array.from({ length: 120 }, () => "none").join(","),
      labelNames: Array.from({ length: 50 }, (_, i) => `Label ${i}`).join(","),
      noLabel: "true",
      noDueDate: "true",
      dueDateFrom: "2000-01-01",
      dueDateTo: "2100-01-01",
      period: "month",
      cursor: "0|a",
    });
    const res = await workspaceApp(TEST_USER, "owner").request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?${query}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: Array<{ id: string }> }>();
    expect(body.tasks.map((t) => t.id)).toEqual(["task-b1"]);
  });

  it("returns empty array when projectIds match no assigned tasks", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/my-tasks?projectIds=${PROJECT_B_ID}`
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ tasks: unknown[] }>();
    expect(body.tasks).toHaveLength(0);
  });

  describe("filters (priority, due date, labels)", () => {
    const FILTER_WS_ID = "ws-mytasks-filters";
    const PROJECT_F1_ID = "proj-f1-filters";
    const PROJECT_F2_ID = "proj-f2-filters";
    const GROUP_F1 = "group-f1-filters";
    const GROUP_F2 = "group-f2-filters";

    async function linkTaskLabel(taskId: string, labelId: string) {
      await d1
        .prepare("INSERT INTO task_label (id, taskId, labelId, createdAt) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), taskId, labelId, Math.floor(Date.now() / 1000))
        .run();
    }

    beforeAll(async () => {
      await seedWorkspace(d1, TEST_USER.id, {
        id: FILTER_WS_ID,
        name: "Filter WS",
        slug: "mytasks-filter-ws",
      });
      await seedProject(d1, FILTER_WS_ID, { id: PROJECT_F1_ID, name: "Filter Alpha" });
      await seedProject(d1, FILTER_WS_ID, { id: PROJECT_F2_ID, name: "Filter Beta" });
      await seedTaskGroup(d1, PROJECT_F1_ID, { id: GROUP_F1, name: "To Do" });
      await seedTaskGroup(d1, PROJECT_F2_ID, { id: GROUP_F2, name: "To Do" });

      const labelBugF1 = await seedLabel(d1, PROJECT_F1_ID, "Bug");
      const labelFrontendF1 = await seedLabel(d1, PROJECT_F1_ID, "Frontend");
      const labelNoneF1 = await seedLabel(d1, PROJECT_F1_ID, "none");
      const labelUrgentWorkF1 = await seedLabel(d1, PROJECT_F1_ID, "Urgent-Work");
      const labelBugF2 = await seedLabel(d1, PROJECT_F2_ID, "bug");

      await seedTask(d1, PROJECT_F1_ID, GROUP_F1, {
        id: "task-f1-urgent",
        title: "F1 urgent bug",
        assigneeId: TEST_USER.id,
        priority: "urgent",
        dueDate: new Date("2030-03-15T00:00:00.000Z"),
      });
      await seedTask(d1, PROJECT_F1_ID, GROUP_F1, {
        id: "task-f1-low",
        title: "F1 low frontend",
        assigneeId: TEST_USER.id,
        priority: "low",
        dueDate: new Date("2030-03-20T00:00:00.000Z"),
      });
      await seedTask(d1, PROJECT_F1_ID, GROUP_F1, {
        id: "task-f1-nodate",
        title: "F1 medium, no due date, no labels",
        assigneeId: TEST_USER.id,
        priority: "medium",
      });
      await seedTask(d1, PROJECT_F1_ID, GROUP_F1, {
        id: "task-f1-nonelabel",
        title: "F1 task labeled 'none'",
        assigneeId: TEST_USER.id,
        priority: "none",
        dueDate: new Date("2030-05-01T00:00:00.000Z"),
      });
      await seedTask(d1, PROJECT_F1_ID, GROUP_F1, {
        id: "task-f1-completed-bug",
        title: "F1 completed bug",
        assigneeId: TEST_USER.id,
        priority: "urgent",
        completed: true,
        dueDate: new Date("2030-03-15T00:00:00.000Z"),
      });
      await seedTask(d1, PROJECT_F2_ID, GROUP_F2, {
        id: "task-f2-high",
        title: "F2 high bug",
        assigneeId: TEST_USER.id,
        priority: "high",
        dueDate: new Date("2030-03-15T00:00:00.000Z"),
      });
      await seedTask(d1, PROJECT_F2_ID, GROUP_F2, {
        id: "task-f2-none",
        title: "F2 no labels",
        assigneeId: TEST_USER.id,
        priority: "none",
        dueDate: new Date("2030-04-01T00:00:00.000Z"),
      });

      await linkTaskLabel("task-f1-urgent", labelBugF1);
      await linkTaskLabel("task-f1-urgent", labelUrgentWorkF1);
      await linkTaskLabel("task-f1-low", labelFrontendF1);
      await linkTaskLabel("task-f1-nonelabel", labelNoneF1);
      await linkTaskLabel("task-f1-completed-bug", labelBugF1);
      await linkTaskLabel("task-f2-high", labelBugF2);
    });

    function myTasksUrl(query: string) {
      return `/workspaces/${FILTER_WS_ID}/dashboard/my-tasks?${query}`;
    }

    async function fetchIds(query: string): Promise<string[]> {
      const app = workspaceApp(TEST_USER, "owner");
      const res = await app.request(myTasksUrl(query));
      expect(res.status).toBe(200);
      const body = await res.json<{ tasks: Array<{ id: string }> }>();
      return body.tasks.map((t) => t.id);
    }

    it("filters by a single priority", async () => {
      const ids = await fetchIds("priority=urgent");
      expect(ids).toEqual(["task-f1-urgent"]);
    });

    it("filters by a priority CSV (OR within the dimension)", async () => {
      const ids = await fetchIds("priority=urgent,high");
      expect(ids.sort()).toEqual(["task-f1-urgent", "task-f2-high"]);
    });

    it("returns 400 for an invalid priority value", async () => {
      const app = workspaceApp(TEST_USER, "owner");
      const res = await app.request(myTasksUrl("priority=urgent,banana"));
      expect(res.status).toBe(400);
    });

    it("includes tasks on the UTC day boundary in a single-day range (Risk 4)", async () => {
      const ids = await fetchIds("dueDateFrom=2030-03-15&dueDateTo=2030-03-15");
      expect(ids.sort()).toEqual(["task-f1-urgent", "task-f2-high"]);
    });

    it("excludes a UTC-midnight task when the range ends the day before (Risk 4)", async () => {
      const ids = await fetchIds("dueDateFrom=2030-03-01&dueDateTo=2030-03-14");
      expect(ids).toEqual([]);
    });

    it("excludes a UTC-midnight task when the range starts the day after (Risk 4)", async () => {
      const ids = await fetchIds("dueDateFrom=2030-03-16&dueDateTo=2030-03-19");
      expect(ids).toEqual([]);
    });

    it("applies an open-ended dueDateFrom and excludes tasks without a due date", async () => {
      const ids = await fetchIds("dueDateFrom=2030-03-20");
      expect(ids.sort()).toEqual(["task-f1-low", "task-f1-nonelabel", "task-f2-none"]);
    });

    it("noDueDate alone returns only tasks without a due date", async () => {
      const ids = await fetchIds("noDueDate=true");
      expect(ids).toEqual(["task-f1-nodate"]);
    });

    it("range + noDueDate compose with OR (in range, or no due date)", async () => {
      const ids = await fetchIds("dueDateFrom=2030-03-15&dueDateTo=2030-03-15&noDueDate=true");
      expect(ids.sort()).toEqual(["task-f1-nodate", "task-f1-urgent", "task-f2-high"]);
    });

    it("period + noDueDate yields no rows (Risk 5)", async () => {
      const ids = await fetchIds("period=week&noDueDate=true");
      expect(ids).toEqual([]);
    });

    it("matches labelNames case-insensitively across projects by name", async () => {
      const ids = await fetchIds("labelNames=BUG");
      expect(ids.sort()).toEqual(["task-f1-urgent", "task-f2-high"]);
    });

    it("finds a label by its exact name when a capital is outside A to Z", async () => {
      const labelId = await seedLabel(d1, PROJECT_F1_ID, "Ärger");
      await linkTaskLabel("task-f1-low", labelId);
      const ids = await fetchIds(`labelNames=${encodeURIComponent("Ärger")}`);
      expect(ids).toEqual(["task-f1-low"]);
    });

    it("returns a task once even when several of its labels match", async () => {
      const ids = await fetchIds("labelNames=Bug,URGENT-WORK");
      expect(ids).toEqual(["task-f1-urgent", "task-f2-high"]);
    });

    it("treats 'none' in labelNames as a literal label name, not a sentinel", async () => {
      const ids = await fetchIds("labelNames=none");
      expect(ids).toEqual(["task-f1-nonelabel"]);
    });

    it("noLabel returns only tasks without any label", async () => {
      const ids = await fetchIds("noLabel=true");
      expect(ids.sort()).toEqual(["task-f1-nodate", "task-f2-none"]);
    });

    it("labelNames + noLabel compose with OR", async () => {
      const ids = await fetchIds("labelNames=Frontend&noLabel=true");
      expect(ids.sort()).toEqual(["task-f1-low", "task-f1-nodate", "task-f2-none"]);
    });

    it("combines dimensions with AND semantics", async () => {
      const ids = await fetchIds("priority=urgent&labelNames=bug");
      expect(ids).toEqual(["task-f1-urgent"]);
    });

    it("returns 400 for a malformed due date", async () => {
      const app = workspaceApp(TEST_USER, "owner");
      const res = await app.request(myTasksUrl("dueDateFrom=03/15/2030"));
      expect(res.status).toBe(400);
      const body = await res.json<{ error: string }>();
      expect(body.error).toBe("Validation failed");
    });

    it("paginates with a cursor under label filters", async () => {
      const app = workspaceApp(TEST_USER, "owner");

      const res1 = await app.request(myTasksUrl("labelNames=bug&limit=1"));
      expect(res1.status).toBe(200);
      const body1 = await res1.json<{
        tasks: Array<{ id: string }>;
        nextCursor: string | null;
      }>();
      expect(body1.tasks).toHaveLength(1);
      expect(body1.tasks[0].id).toBe("task-f1-urgent");
      expect(body1.nextCursor).not.toBeNull();

      const res2 = await app.request(
        myTasksUrl(`labelNames=bug&limit=1&cursor=${encodeURIComponent(body1.nextCursor!)}`)
      );
      expect(res2.status).toBe(200);
      const body2 = await res2.json<{
        tasks: Array<{ id: string }>;
        nextCursor: string | null;
      }>();
      expect(body2.tasks).toHaveLength(1);
      expect(body2.tasks[0].id).toBe("task-f2-high");
    });
  });
});

describe("upcomingTasks", () => {
  it("returns tasks grouped into time buckets for an owner", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/upcoming`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      buckets: Record<string, Array<{ id: string }>>;
      nextCursor: string | null;
    }>();

    expect(body.buckets).toHaveProperty("overdue");
    expect(body.buckets).toHaveProperty("today");
    expect(body.buckets).toHaveProperty("this_week");
    expect(body.buckets).toHaveProperty("next_week");
    expect(body.buckets).toHaveProperty("this_month");
    expect(body.buckets).toHaveProperty("later");

    const allBucketTasks = Object.values(body.buckets).flat();
    const allIds = allBucketTasks.map((t) => t.id);
    expect(allIds).toContain("task-a1");
    expect(allIds).toContain("task-a2");
    expect(allIds).toContain("task-b1");
    expect(allIds).not.toContain("task-a3");
    expect(allIds).not.toContain("task-b2");
  });

  it("non-elevated member only sees tasks from their projects", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/upcoming`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      buckets: Record<string, Array<{ id: string }>>;
      nextCursor: string | null;
    }>();

    const allIds = Object.values(body.buckets)
      .flat()
      .map((t) => t.id);

    expect(allIds).toContain("task-a1");
    expect(allIds).toContain("task-a2");
    expect(allIds).not.toContain("task-b1");
  });

  it("paginates with limit and cursor", async () => {
    const app = workspaceApp(TEST_USER, "owner");

    const res1 = await app.request(`/workspaces/${WORKSPACE_ID}/dashboard/upcoming?limit=3`);

    expect(res1.status).toBe(200);
    const body1 = await res1.json<{
      buckets: Record<string, Array<{ id: string }>>;
      nextCursor: string | null;
    }>();

    const firstPageIds = Object.values(body1.buckets)
      .flat()
      .map((t) => t.id);
    expect(firstPageIds).toHaveLength(3);
    expect(body1.nextCursor).not.toBeNull();

    const res2 = await app.request(
      `/workspaces/${WORKSPACE_ID}/dashboard/upcoming?limit=3&cursor=${encodeURIComponent(body1.nextCursor!)}`
    );

    expect(res2.status).toBe(200);
    const body2 = await res2.json<{
      buckets: Record<string, Array<{ id: string }>>;
      nextCursor: string | null;
    }>();

    const secondPageIds = Object.values(body2.buckets)
      .flat()
      .map((t) => t.id);
    expect(secondPageIds).toHaveLength(2);

    for (const id of secondPageIds) {
      expect(firstPageIds).not.toContain(id);
    }
  });

  it("returns empty buckets when workspace has no upcoming tasks", async () => {
    const emptyWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "No Tasks WS",
      slug: "no-tasks-ws",
    });
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${emptyWsId}/dashboard/upcoming`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      buckets: Record<string, Array<{ id: string }>>;
      nextCursor: string | null;
    }>();

    const totalTasks = Object.values(body.buckets).flat().length;
    expect(totalTasks).toBe(0);
    expect(body.nextCursor).toBeNull();
  });
});

describe("projectDashboard", () => {
  it("returns task counts, tasks by group, tasks per member, and upcoming tasks", async () => {
    const app = projectApp();
    const res = await app.request(`/projects/${PROJECT_A_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      taskCounts: { activeCount: number; completedCount: number; totalCount: number };
      tasksByGroup: Array<{ taskGroupId: string; taskGroupName: string; count: number }>;
      tasksPerMember: Array<{ id: string; count: number }>;
      upcomingTasks: Array<{ id: string }>;
      overdueTasks: Array<{ id: string }>;
      priorityBreakdown: Array<{ priority: string; count: number }>;
    }>();

    expect(body.taskCounts.activeCount).toBe(5);
    expect(body.taskCounts.completedCount).toBe(2);
    expect(body.taskCounts.totalCount).toBe(7);

    const todoGroup = body.tasksByGroup.find((g) => g.taskGroupId === GROUP_TODO_A);
    const doneGroup = body.tasksByGroup.find((g) => g.taskGroupId === GROUP_DONE_A);
    expect(todoGroup).toBeDefined();
    expect(todoGroup!.count).toBe(5);
    expect(todoGroup!.taskGroupName).toBe("To Do");
    expect(doneGroup).toBeDefined();
    expect(doneGroup!.count).toBe(2);
    expect(doneGroup!.taskGroupName).toBe("Done");

    const userTasks = body.tasksPerMember.find((m) => m.id === TEST_USER.id);
    const user2Tasks = body.tasksPerMember.find((m) => m.id === TEST_USER_2.id);
    expect(userTasks).toBeDefined();
    expect(userTasks!.count).toBe(3);
    expect(user2Tasks).toBeDefined();
    expect(user2Tasks!.count).toBe(1);

    const upcomingIds = body.upcomingTasks.map((t) => t.id);
    expect(upcomingIds).toContain("task-a1");
    expect(upcomingIds).toContain("task-a2");
    expect(upcomingIds).not.toContain("task-a-overdue1");
    expect(upcomingIds).not.toContain("task-a-overdue2");
  });

  it("returns overdue tasks that are past due and not completed", async () => {
    const app = projectApp();
    const res = await app.request(`/projects/${PROJECT_A_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      overdueTasks: Array<{
        id: string;
        title: string;
        priority: string;
        assigneeName: string | null;
      }>;
    }>();

    const overdueIds = body.overdueTasks.map((t) => t.id);
    expect(overdueIds).toContain("task-a-overdue1");
    expect(overdueIds).toContain("task-a-overdue2");
    expect(overdueIds).not.toContain("task-a-overdue-completed");

    const overdue1 = body.overdueTasks.find((t) => t.id === "task-a-overdue1");
    expect(overdue1).toBeDefined();
    expect(overdue1!.priority).toBe("urgent");
    expect(overdue1!.assigneeName).toBe(TEST_USER.name);

    const overdue2 = body.overdueTasks.find((t) => t.id === "task-a-overdue2");
    expect(overdue2).toBeDefined();
    expect(overdue2!.assigneeName).toBeNull();
  });

  it("returns priority breakdown for active tasks only", async () => {
    const app = projectApp();
    const res = await app.request(`/projects/${PROJECT_A_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      priorityBreakdown: Array<{ priority: string; count: number }>;
    }>();

    const countMap = new Map(body.priorityBreakdown.map((p) => [p.priority, p.count]));
    expect(countMap.get("urgent")).toBe(1);
    expect(countMap.get("high")).toBe(1);
    expect(countMap.get("medium")).toBe(1);
    expect(countMap.get("none")).toBe(2);
    const total = body.priorityBreakdown.reduce((sum, p) => sum + p.count, 0);
    expect(total).toBe(5);
  });

  it("returns zeros for a project with no tasks", async () => {
    const bareProjectId = await seedProject(d1, WORKSPACE_ID, {
      name: "Empty Project",
    });

    const app = projectApp(TEST_USER, bareProjectId);

    const res = await app.request(`/projects/${bareProjectId}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      taskCounts: { activeCount: number; completedCount: number; totalCount: number };
      tasksByGroup: Array<unknown>;
      tasksPerMember: Array<unknown>;
      upcomingTasks: Array<unknown>;
      overdueTasks: Array<unknown>;
      priorityBreakdown: Array<unknown>;
    }>();

    expect(body.taskCounts).toEqual({
      activeCount: 0,
      completedCount: 0,
      totalCount: 0,
    });
    expect(body.tasksByGroup).toHaveLength(0);
    expect(body.tasksPerMember).toHaveLength(0);
    expect(body.upcomingTasks).toHaveLength(0);
    expect(body.overdueTasks).toHaveLength(0);
    expect(body.priorityBreakdown).toHaveLength(0);
  });

  it("returns dashboard for Project B with correct counts", async () => {
    const app = projectApp(TEST_USER, PROJECT_B_ID);

    const res = await app.request(`/projects/${PROJECT_B_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      taskCounts: { activeCount: number; completedCount: number; totalCount: number };
      tasksByGroup: Array<{ taskGroupId: string; count: number }>;
      tasksPerMember: Array<{ id: string; count: number }>;
      upcomingTasks: Array<{ id: string }>;
    }>();

    expect(body.taskCounts.activeCount).toBe(2);
    expect(body.taskCounts.completedCount).toBe(0);
    expect(body.taskCounts.totalCount).toBe(2);

    expect(body.tasksByGroup).toHaveLength(1);
    expect(body.tasksByGroup[0].taskGroupId).toBe(GROUP_TODO_B);
    expect(body.tasksByGroup[0].count).toBe(2);

    expect(body.tasksPerMember).toHaveLength(1);
    expect(body.tasksPerMember[0].id).toBe(TEST_USER.id);
    expect(body.tasksPerMember[0].count).toBe(1);

    const upcomingIds = body.upcomingTasks.map((t) => t.id);
    expect(upcomingIds).toContain("task-b1");
    expect(upcomingIds).not.toContain("task-b2");
  });

  it("returns cost aggregation, budget, and cost per member", async () => {
    const app = projectApp();
    const res = await app.request(`/projects/${PROJECT_A_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      costAggregation: {
        totalCost: number;
        completedCost: number;
        activeCost: number;
        tasksWithCost: number;
      };
      budget: number | null;
      costPerMember: Array<{ id: string; name: string; totalCost: number }>;
    }>();

    expect(body.costAggregation.totalCost).toBe(30000);
    expect(body.costAggregation.completedCost).toBe(10000);
    expect(body.costAggregation.activeCost).toBe(20000);
    expect(body.costAggregation.tasksWithCost).toBe(3);

    expect(body.budget).toBe(50000);

    const user1Cost = body.costPerMember.find((m) => m.id === TEST_USER.id);
    expect(user1Cost).toBeDefined();
    expect(user1Cost!.totalCost).toBe(15000);

    const user2Cost = body.costPerMember.find((m) => m.id === TEST_USER_2.id);
    expect(user2Cost).toBeDefined();
    expect(user2Cost!.totalCost).toBe(15000);
  });

  it("returns zero cost and null budget for a project with no cost data", async () => {
    const app = projectApp(TEST_USER, PROJECT_B_ID);
    const res = await app.request(`/projects/${PROJECT_B_ID}/dashboard`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      costAggregation: { totalCost: number; tasksWithCost: number };
      budget: number | null;
      costPerMember: Array<unknown>;
    }>();

    expect(body.costAggregation.totalCost).toBe(0);
    expect(body.costAggregation.tasksWithCost).toBe(0);
    expect(body.budget).toBeNull();
    expect(body.costPerMember).toHaveLength(0);
  });
});

describe("projectActivity", () => {
  it("returns activities scoped to the project with task titles", async () => {
    const app = projectApp();
    const res = await app.request(`/projects/${PROJECT_A_ID}/activity`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      activities: Array<{
        id: string;
        taskId: string;
        taskTitle: string;
        actorName: string | null;
        action: string;
      }>;
      nextCursor: string | null;
    }>();

    const activityIds = body.activities.map((a) => a.id);
    expect(activityIds).toContain("act-1");
    expect(activityIds).toContain("act-2");
    expect(activityIds).toContain("act-3");
    expect(activityIds).not.toContain("act-b1");

    const act1 = body.activities.find((a) => a.id === "act-1");
    expect(act1).toBeDefined();
    expect(act1!.taskTitle).toBe("Task A1");
    expect(act1!.actorName).toBe(TEST_USER.name);
    expect(act1!.action).toBe("created");

    expect(body.activities[0].id).toBe("act-3");
  });

  it("paginates with limit and cursor", async () => {
    const app = projectApp();

    const res1 = await app.request(`/projects/${PROJECT_A_ID}/activity?limit=2`);
    expect(res1.status).toBe(200);
    const body1 = await res1.json<{
      activities: Array<{ id: string }>;
      nextCursor: string | null;
    }>();

    expect(body1.activities).toHaveLength(2);
    expect(body1.nextCursor).not.toBeNull();

    const res2 = await app.request(
      `/projects/${PROJECT_A_ID}/activity?limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`
    );
    expect(res2.status).toBe(200);
    const body2 = await res2.json<{
      activities: Array<{ id: string }>;
      nextCursor: string | null;
    }>();

    expect(body2.activities).toHaveLength(1);
    expect(body2.activities[0].id).not.toBe(body1.activities[0].id);
    expect(body2.activities[0].id).not.toBe(body1.activities[1].id);
  });

  it("returns empty for a project with no activity", async () => {
    const bareProjectId = await seedProject(d1, WORKSPACE_ID, {
      name: "No Activity Project",
    });

    const bareApp = projectApp(TEST_USER, bareProjectId);
    const res = await bareApp.request(`/projects/${bareProjectId}/activity`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      activities: Array<unknown>;
      nextCursor: string | null;
    }>();

    expect(body.activities).toHaveLength(0);
    expect(body.nextCursor).toBeNull();
  });
});

describe("workspaceActivity", () => {
  it("returns activities across all projects for an owner (elevated)", async () => {
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/activity`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      activities: Array<{
        id: string;
        taskId: string;
        taskTitle: string;
        projectId: string;
        projectName: string;
        actorName: string | null;
        action: string;
      }>;
      nextCursor: string | null;
    }>();

    const activityIds = body.activities.map((a) => a.id);
    expect(activityIds).toContain("act-1");
    expect(activityIds).toContain("act-2");
    expect(activityIds).toContain("act-3");
    expect(activityIds).toContain("act-b1");

    const actB1 = body.activities.find((a) => a.id === "act-b1");
    expect(actB1).toBeDefined();
    expect(actB1!.projectName).toBe("Project Beta");
    expect(actB1!.projectId).toBe(PROJECT_B_ID);

    const act1 = body.activities.find((a) => a.id === "act-1");
    expect(act1!.projectName).toBe("Project Alpha");
    expect(act1!.taskTitle).toBe("Task A1");

    expect(body.activities[0].id).toBe("act-b1");
  });

  it("non-elevated member only sees activities from their projects", async () => {
    const app = workspaceApp(TEST_USER_2, "member");
    const res = await app.request(`/workspaces/${WORKSPACE_ID}/activity`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      activities: Array<{ id: string; projectId: string }>;
      nextCursor: string | null;
    }>();

    const activityIds = body.activities.map((a) => a.id);
    expect(activityIds).toContain("act-1");
    expect(activityIds).toContain("act-2");
    expect(activityIds).toContain("act-3");
    expect(activityIds).not.toContain("act-b1");

    for (const a of body.activities) {
      expect(a.projectId).toBe(PROJECT_A_ID);
    }
  });

  it("paginates with limit and cursor", async () => {
    const app = workspaceApp(TEST_USER, "owner");

    const res1 = await app.request(`/workspaces/${WORKSPACE_ID}/activity?limit=2`);
    expect(res1.status).toBe(200);
    const body1 = await res1.json<{
      activities: Array<{ id: string }>;
      nextCursor: string | null;
    }>();

    expect(body1.activities).toHaveLength(2);
    expect(body1.nextCursor).not.toBeNull();

    const res2 = await app.request(
      `/workspaces/${WORKSPACE_ID}/activity?limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`
    );
    expect(res2.status).toBe(200);
    const body2 = await res2.json<{
      activities: Array<{ id: string }>;
      nextCursor: string | null;
    }>();

    expect(body2.activities).toHaveLength(2);
    const firstIds = new Set(body1.activities.map((a) => a.id));
    for (const a of body2.activities) {
      expect(firstIds.has(a.id)).toBe(false);
    }
  });

  it("returns empty for a workspace with no activity", async () => {
    const emptyWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "No Activity WS",
      slug: "no-activity-ws",
    });
    const app = workspaceApp(TEST_USER, "owner");
    const res = await app.request(`/workspaces/${emptyWsId}/activity`);

    expect(res.status).toBe(200);
    const body = await res.json<{
      activities: Array<unknown>;
      nextCursor: string | null;
    }>();

    expect(body.activities).toHaveLength(0);
    expect(body.nextCursor).toBeNull();
  });
});
