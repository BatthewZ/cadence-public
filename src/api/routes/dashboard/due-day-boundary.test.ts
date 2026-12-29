import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  TEST_USER,
} from "../../test-utils";
import dashboardRoutes from "./dashboard.routes";

const WORKSPACE = "ws-due-day";
const PROJECT = "project-due-day";

const DUE_DAYS = [
  "2026-03-10",
  "2026-03-11",
  "2026-03-12",
  "2026-03-15",
  "2026-03-16",
  "2026-03-22",
  "2026-03-23",
  "2026-03-31",
  "2026-04-01",
];
const LATE_ON_THE_10TH = "2026-03-10T23:59:59.000Z";

let d1: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  await seedWorkspace(d1, TEST_USER.id, { id: WORKSPACE, slug: WORKSPACE });
  await seedProject(d1, WORKSPACE, { id: PROJECT });
  const group = await seedTaskGroup(d1, PROJECT);
  for (const day of DUE_DAYS) {
    await seedTask(d1, PROJECT, group, { id: day, dueDate: new Date(`${day}T00:00:00.000Z`) });
  }
  await seedTask(d1, PROJECT, group, {
    id: LATE_ON_THE_10TH,
    dueDate: new Date(LATE_ON_THE_10TH),
  });
  await seedTask(d1, PROJECT, group, {
    id: "completed",
    completed: true,
    dueDate: new Date("2026-03-10T00:00:00.000Z"),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => dispose());

async function readAt<T>(now: string, path: string): Promise<T> {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(d1, TEST_USER));
  app.route("/", dashboardRoutes);
  const res = await app.request(path);
  expect(res.status).toBe(200);
  return res.json<T>();
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

const readBuckets = async (now: string) => {
  const { buckets } = await readAt<{ buckets: Record<string, { id: string }[]> }>(
    now,
    `/workspaces/${WORKSPACE}/dashboard/upcoming`
  );
  return Object.fromEntries(Object.entries(buckets).map(([name, rows]) => [name, ids(rows)]));
};

const OVERDUE_ON_THE_11TH = ["2026-03-10", LATE_ON_THE_10TH];

describe.each(["2026-03-11T00:00:00.000Z", "2026-03-11T12:00:00.000Z", "2026-03-11T23:59:59.999Z"])(
  "due dates read at %s",
  (now) => {
    it("lists only earlier days as overdue on the workspace dashboard", async () => {
      const body = await readAt<{ overdueTasks: { id: string }[] }>(
        now,
        `/workspaces/${WORKSPACE}/dashboard`
      );
      expect(ids(body.overdueTasks)).toEqual(OVERDUE_ON_THE_11TH);
    });

    it("splits overdue from upcoming at today on the project dashboard", async () => {
      const body = await readAt<{
        overdueTasks: { id: string }[];
        upcomingTasks: { id: string }[];
      }>(now, `/projects/${PROJECT}/dashboard`);
      expect(ids(body.overdueTasks)).toEqual(OVERDUE_ON_THE_11TH);
      expect(ids(body.upcomingTasks)).toEqual(DUE_DAYS.slice(1));
    });

    it("buckets upcoming tasks by UTC day, Monday-first week and month", async () => {
      expect(await readBuckets(now)).toEqual({
        overdue: OVERDUE_ON_THE_11TH,
        today: ["2026-03-11"],
        this_week: ["2026-03-12", "2026-03-15"],
        next_week: ["2026-03-16", "2026-03-22"],
        this_month: ["2026-03-23", "2026-03-31"],
        later: ["2026-04-01"],
      });
    });
  }
);

it("moves a task due today to overdue when the UTC day ends", async () => {
  const buckets = await readBuckets("2026-03-12T00:00:00.000Z");
  expect(buckets.overdue).toContain("2026-03-11");
  expect(buckets.today).toEqual(["2026-03-12"]);
});

it("treats Sunday as the last day of the week", async () => {
  const buckets = await readBuckets("2026-03-15T10:00:00.000Z");
  expect(buckets.today).toEqual(["2026-03-15"]);
  expect(buckets.this_week).toEqual([]);
  expect(buckets.next_week).toEqual(["2026-03-16", "2026-03-22"]);
});

it("cuts long overdue lists the same way every time when due dates tie", async () => {
  const project = await seedProject(d1, WORKSPACE, { name: "Ties" });
  const group = await seedTaskGroup(d1, project);
  const tied = Array.from({ length: 25 }, (_, i) => `tied-${String(i).padStart(2, "0")}`);
  for (const id of [...tied].reverse()) {
    await seedTask(d1, project, group, { id, dueDate: new Date("2026-03-01T00:00:00.000Z") });
  }
  const now = "2026-03-11T12:00:00.000Z";
  for (const path of [`/workspaces/${WORKSPACE}/dashboard`, `/projects/${project}/dashboard`]) {
    const { overdueTasks } = await readAt<{ overdueTasks: { id: string }[] }>(now, path);
    expect(ids(overdueTasks)).toEqual(tied.slice(0, 20));
  }
});

it.each(["2026-03-11T00:00:00.000Z", "2026-03-11T12:00:00.000Z", "2026-03-11T23:59:59.999Z"])(
  "includes the whole last day of a period, read at %s",
  async (now) => {
    const project = await seedProject(d1, WORKSPACE, { name: `Periods ${now}` });
    const group = await seedTaskGroup(d1, project);
    const seedDue = (due: string) =>
      seedTask(d1, project, group, {
        id: `${project} ${due}`,
        assigneeId: TEST_USER.id,
        dueDate: new Date(due),
      });
    for (const day of ["2026-03-18", "2026-03-25", "2026-04-10"]) {
      await seedDue(`${day}T00:00:00.000Z`);
      await seedDue(`${day}T23:59:59.000Z`);
    }
    await seedDue("2026-04-11T00:00:00.000Z");
    const days = (tasks: { id: string }[]) => tasks.map((t) => t.id.split(" ")[1].slice(0, 10));
    const myTasks = async (period: string) => {
      const query = `period=${period}&projectIds=${project}`;
      const path = `/workspaces/${WORKSPACE}/dashboard/my-tasks?${query}`;
      return days((await readAt<{ tasks: { id: string }[] }>(now, path)).tasks);
    };

    const week = ["2026-03-18", "2026-03-18"];
    const fortnight = [...week, "2026-03-25", "2026-03-25"];
    const month = [...fortnight, "2026-04-10", "2026-04-10"];
    expect(await myTasks("week")).toEqual(week);
    expect(await myTasks("fortnight")).toEqual(fortnight);
    expect(await myTasks("month")).toEqual(month);

    const { upcomingTasks } = await readAt<{ upcomingTasks: { id: string }[] }>(
      now,
      `/projects/${project}/dashboard`
    );
    expect(days(upcomingTasks)).toEqual(month);
  }
);
