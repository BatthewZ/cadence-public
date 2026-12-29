/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

import { MAX_FILTER_IDS } from "../../../shared/constants/limits";
import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  type ReplyCase,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
} from "../../test-utils";
import dashboardRoutes from "./dashboard.routes";

const OWNER = makeTestUser("owner", "Owner");
const DAY_MS = 24 * 60 * 60 * 1000;

const send = {} as Record<"owner", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let here: { workspaceId: string; projectId: string };

const dueInDays = (days: number) =>
  new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS + days * DAY_MS);

beforeAll(async () => {
  let d1: D1Database;
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, OWNER);
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  const projectId = await seedProject(d1, workspaceId, { name: "Kites", budget: 50000 });
  await seedProjectMember(d1, projectId, OWNER.id, "admin");
  const archived = await seedProject(d1, workspaceId, { name: "Old", status: "archived" });
  await seedTask(d1, archived, await seedTaskGroup(d1, archived), { completed: true });

  const group = await seedTaskGroup(d1, projectId);
  const mine = { assigneeId: OWNER.id };
  const late = await seedTask(d1, projectId, group, {
    ...mine,
    title: "Late",
    priority: "high",
    cost: 1500,
    dueDate: dueInDays(-3),
  });
  await seedTask(d1, projectId, group, { title: "Late, unassigned", dueDate: dueInDays(-2) });
  await seedTask(d1, projectId, group, { ...mine, title: "Soon", dueDate: dueInDays(0) });
  await seedTask(d1, projectId, group, { title: "Far off", dueDate: dueInDays(90) });
  await seedTask(d1, projectId, group, { ...mine, title: "Someday" });
  await seedTask(d1, projectId, group, { ...mine, title: "Did it", completed: true, cost: 500 });
  await seedLabel(d1, projectId, "sky");
  await seedTaskActivity(d1, late, OWNER.id, { action: "created" });
  await seedTaskActivity(d1, late, OWNER.id, {
    action: "title_changed",
    oldValue: "Lat",
    newValue: "Late",
  });
  here = { workspaceId, projectId };
  send.owner = documentedApi(dashboardRoutes, fakeAuth(d1, OWNER));
});

afterAll(async () => {
  await dispose();
});

const titled = (...titles: string[]) => titles.map((title) => ({ title }));
const invalid = (path: string) => ({ error: "Validation failed", details: [{ path }] });
const MY_TASKS = "GET /workspaces/{workspaceId}/dashboard/my-tasks";
const WORKSPACE_ACTIVITY = "GET /workspaces/{workspaceId}/activity";
const PROJECT_ACTIVITY = "GET /projects/{projectId}/activity";

const cases: ReplyCase[] = [
  [
    "GET /workspaces/{workspaceId}/dashboard 200",
    "with every section filled",
    () => ({}),
    {
      taskCounts: { activeCount: 5, completedCount: 1, totalCount: 6 },
      priorityBreakdown: [
        { priority: "high", count: 1 },
        { priority: "none", count: 4 },
      ],
      tasksPerMember: [{ name: "Owner", image: null, count: 3 }],
      overdueTasks: [
        { title: "Late", projectName: "Kites", assigneeName: "Owner" },
        { title: "Late, unassigned", assigneeName: null },
      ],
      costAggregation: { totalCost: 2000, completedCost: 500, activeCost: 1500, tasksWithCost: 2 },
      archivedSummary: [{ status: "archived", projectCount: 1, totalTasks: 1, completedTasks: 1 }],
    },
  ],
  [
    "GET /projects/{projectId}/dashboard 200",
    "with every section filled",
    () => ({}),
    {
      tasksByGroup: [{ count: 6 }],
      tasksPerMember: [{ name: "Owner", count: 4 }],
      upcomingTasks: titled("Soon"),
      overdueTasks: titled("Late", "Late, unassigned"),
      budget: 50000,
      costPerMember: [{ name: "Owner", totalCost: 2000 }],
    },
  ],
  [
    `${MY_TASKS} 200`,
    "ignoring an unreadable cursor, the earliest due first and undated last",
    () => ({ query: "limit=200&cursor=yesterday" }),
    { tasks: titled("Late", "Soon", "Someday"), nextCursor: null },
  ],
  [`${MY_TASKS} 400`, "for a limit of 201", () => ({ query: "limit=201" }), invalid("limit")],
  [
    `${MY_TASKS} 400`,
    "for one project too many",
    () => ({
      query: `projectIds=${Array(MAX_FILTER_IDS + 1)
        .fill("p")
        .join()}`,
    }),
    invalid("projectIds"),
  ],
  [
    "GET /workspaces/{workspaceId}/dashboard/upcoming 200",
    "with overdue tasks and other people's",
    () => ({ query: "limit=200" }),
    {
      buckets: {
        overdue: titled("Late", "Late, unassigned"),
        today: titled("Soon"),
        later: titled("Far off"),
      },
      nextCursor: null,
    },
  ],
  [
    `${WORKSPACE_ACTIVITY} 200`,
    "naming the project",
    () => ({ query: "limit=50" }),
    { activities: [{ projectName: "Kites" }, { taskTitle: "Late" }], nextCursor: null },
  ],
  [
    `${WORKSPACE_ACTIVITY} 400`,
    "for a limit of 51",
    () => ({ query: "limit=51" }),
    invalid("limit"),
  ],
  [
    `${PROJECT_ACTIVITY} 200`,
    "with one change for a limit below the least",
    () => ({ query: "limit=-5" }),
    { activities: [{ actorName: "Owner" }], nextCursor: expect.any(String) as string },
  ],
  [
    `${PROJECT_ACTIVITY} 200`,
    "for a limit that is no number, or given twice",
    () => ({ query: "limit=lots&limit=500" }),
    { activities: [{}, {}] },
  ],
];

describe("dashboard and activity replies are as declared", () => {
  itRepliesAsDeclared({ routes: dashboardRoutes, send, here: () => here, cases });
});
