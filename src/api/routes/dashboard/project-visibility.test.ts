import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ApiToken } from "../../../db/schema";
import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  makeTestUser,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import projectRoutes from "../projects/projects.routes";
import searchRoutes from "../search/search.routes";
import dashboardRoutes from "./dashboard.routes";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * MS_PER_DAY);

const OWNER = makeTestUser("vis-owner", "Olive Owner");
const ADMIN = makeTestUser("vis-admin", "Adam Admin");
const MEMBER = makeTestUser("vis-member", "Mia Member");
const UNASSIGNED = makeTestUser("vis-unassigned", "Uma Unassigned");
const STRANGER = makeTestUser("vis-stranger", "Sam Stranger");

const WORKSPACE = "ws-visibility";

const ALPHA = {
  id: "vis-1-alpha",
  name: "Alpha",
  status: "active",
  assignee: OWNER,
  priority: "high",
  cost: 1,
  memberCount: 1,
};
const BETA = {
  id: "vis-2-beta",
  name: "Beta",
  status: "active",
  assignee: ADMIN,
  priority: "low",
  cost: 10,
  memberCount: 2,
};
const GAMMA = {
  id: "vis-3-gamma",
  name: "Gamma",
  status: "active",
  assignee: MEMBER,
  priority: "urgent",
  cost: 100,
  memberCount: 0,
};
const ARCHIVED = {
  id: "vis-4-archived",
  name: "Old",
  status: "archived",
  assignee: OWNER,
  priority: "medium",
  cost: 1000,
  memberCount: 1,
};
const PROJECTS = [ALPHA, BETA, GAMMA, ARCHIVED];
type SeededProject = (typeof PROJECTS)[number];

const selectedProjects = (userId: string, ...projects: SeededProject[]) =>
  fakePat({
    userId,
    workspaceId: WORKSPACE,
    projectScope: "selected",
    projectIds: JSON.stringify(projects.map((p) => p.id)),
  });

const CALLERS = [
  { caller: "owner", user: OWNER, token: null, visible: PROJECTS },
  { caller: "admin", user: ADMIN, token: null, visible: PROJECTS },
  { caller: "project member", user: MEMBER, token: null, visible: [ALPHA, ARCHIVED] },
  { caller: "workspace member of no project", user: UNASSIGNED, token: null, visible: [] },
  {
    caller: "owner's token narrowed to one project",
    user: OWNER,
    token: selectedProjects(OWNER.id, BETA),
    visible: [BETA],
  },
  {
    caller: "member's token naming a project they cannot see",
    user: MEMBER,
    token: selectedProjects(MEMBER.id, ALPHA, BETA),
    visible: [ALPHA],
  },
];

let d1: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const user of [OWNER, ADMIN, MEMBER, UNASSIGNED, STRANGER]) await seedUser(d1, user);
  await seedWorkspace(d1, OWNER.id, { id: WORKSPACE, slug: WORKSPACE });
  await seedWorkspaceMember(d1, WORKSPACE, ADMIN.id, "admin");
  await seedWorkspaceMember(d1, WORKSPACE, MEMBER.id, "member");
  await seedWorkspaceMember(d1, WORKSPACE, UNASSIGNED.id, "member");

  for (const [index, project] of PROJECTS.entries()) {
    await seedProject(d1, WORKSPACE, { ...project, description: "findme project" });
    const group = await seedTaskGroup(d1, project.id);
    const active = { assigneeId: project.assignee.id, priority: project.priority };
    await seedTask(d1, project.id, group, {
      ...active,
      id: `${project.id}-overdue`,
      title: "findme overdue",
      cost: project.cost,
      dueDate: daysFromNow(index - 10),
    });
    await seedTask(d1, project.id, group, {
      ...active,
      id: `${project.id}-ahead`,
      title: "Ahead",
      dueDate: daysFromNow(index + 10),
    });
    await seedTask(d1, project.id, group, {
      id: `${project.id}-done`,
      title: "Done",
      completed: true,
    });
    await seedTaskActivity(d1, `${project.id}-ahead`, OWNER.id, {
      id: `${project.id}-activity`,
      createdAt: daysFromNow(index - 10),
    });
    await seedLabel(d1, project.id, `Label ${project.name}`);
  }
  await seedProjectMember(d1, ALPHA.id, MEMBER.id);
  await seedProjectMember(d1, ARCHIVED.id, MEMBER.id);
  await seedProjectMember(d1, BETA.id, OWNER.id);
  await seedProjectMember(d1, BETA.id, ADMIN.id);
});

afterAll(() => dispose());

function request(path: string, user: typeof OWNER, token: ApiToken | null) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, user, { apiToken: token }));
  app.route("/", dashboardRoutes);
  app.route("/", searchRoutes);
  app.route("/", projectRoutes);
  return app.request(`/workspaces/${WORKSPACE}${path}`);
}

async function read<T>(path: string, user: typeof OWNER, token: ApiToken | null): Promise<T> {
  const res = await request(path, user, token);
  expect(res.status).toBe(200);
  return res.json<T>();
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
const isActive = (project: SeededProject) => project.status === "active";

describe.each(CALLERS)("project visibility for $caller", ({ user, token, visible }) => {
  const active = visible.filter(isActive);

  it("rolls up only visible projects on the workspace dashboard", async () => {
    const body = await read<{
      projects: { id: string }[];
      taskCounts: object;
      priorityBreakdown: { priority: string; count: number }[];
      tasksPerMember: { id: string; count: number }[];
      overdueTasks: { id: string }[];
      costAggregation: object;
      archivedSummary: object[];
    }>("/dashboard", user, token);

    expect(body.projects).toEqual(
      visible.map(({ id, name, status, memberCount }) => ({
        id,
        name,
        status,
        memberCount,
        taskCounts: { active: 2, completed: 1, total: 3 },
      }))
    );
    expect(body.taskCounts).toEqual({
      activeCount: active.length * 2,
      completedCount: active.length,
      totalCount: active.length * 3,
    });
    expect(new Map(body.priorityBreakdown.map((p) => [p.priority, p.count]))).toEqual(
      new Map(active.map((p) => [p.priority, 2]))
    );
    expect(new Map(body.tasksPerMember.map((m) => [m.id, m.count]))).toEqual(
      new Map(active.map((p) => [p.assignee.id, 2]))
    );
    expect(ids(body.overdueTasks)).toEqual(active.map((p) => `${p.id}-overdue`));

    const cost = active.reduce((sum, p) => sum + p.cost, 0);
    expect(body.costAggregation).toEqual({
      totalCost: cost,
      completedCost: 0,
      activeCost: cost,
      tasksWithCost: active.length,
    });
    expect(body.archivedSummary).toEqual(
      visible.includes(ARCHIVED)
        ? [{ status: "archived", projectCount: 1, totalTasks: 3, completedTasks: 1 }]
        : []
    );
  });

  it("lists dated tasks from visible active projects, soonest first", async () => {
    const { buckets } = await read<{ buckets: Record<string, { id: string }[]> }>(
      "/dashboard/upcoming",
      user,
      token
    );
    expect(ids(Object.values(buckets).flat())).toEqual([
      ...active.map((p) => `${p.id}-overdue`),
      ...active.map((p) => `${p.id}-ahead`),
    ]);
  });

  it("lists activity from visible projects, newest first", async () => {
    const { activities } = await read<{ activities: { id: string }[] }>("/activity", user, token);
    expect(ids(activities)).toEqual(visible.map((p) => `${p.id}-activity`).reverse());
  });

  it("finds visible projects and their tasks in search", async () => {
    const body = await read<{ projects: { id: string }[]; tasks: { id: string }[] }>(
      "/search?q=findme",
      user,
      token
    );
    expect(ids(body.projects).sort()).toEqual(ids(visible));
    expect(ids(body.tasks).sort()).toEqual(visible.map((p) => `${p.id}-overdue`));
  });

  it("offers labels from visible active projects by name", async () => {
    const { labels } = await read<{ labels: { name: string }[] }>("/labels", user, token);
    expect(labels.map((l) => l.name)).toEqual(active.map((p) => `Label ${p.name}`));
  });
});

describe("My Tasks for an assignee", () => {
  const myTaskIds = async (user: typeof OWNER) =>
    ids((await read<{ tasks: { id: string }[] }>("/dashboard/my-tasks", user, null)).tasks);

  it("shows a workspace admin their task in a project they are not on", async () => {
    expect(await myTaskIds(OWNER)).toEqual([`${ALPHA.id}-overdue`, `${ALPHA.id}-ahead`]);
  });

  it("hides tasks from someone never on the project", async () => {
    expect(await myTaskIds(MEMBER)).toEqual([]);
  });

  it("shows tasks to a project member and hides them once removed", async () => {
    await seedProjectMember(d1, GAMMA.id, MEMBER.id);
    expect(await myTaskIds(MEMBER)).toEqual([`${GAMMA.id}-overdue`, `${GAMMA.id}-ahead`]);

    await d1
      .prepare("DELETE FROM project_member WHERE projectId = ? AND userId = ?")
      .bind(GAMMA.id, MEMBER.id)
      .run();
    expect(await myTaskIds(MEMBER)).toEqual([]);
  });
});

describe("project visibility for someone outside the workspace", () => {
  it.each([
    "/dashboard",
    "/dashboard/upcoming",
    "/dashboard/my-tasks",
    "/activity",
    "/search?q=findme",
    "/labels",
  ])("refuses %s", async (path) => {
    expect((await request(path, STRANGER, null)).status).toBe(403);
  });
});
