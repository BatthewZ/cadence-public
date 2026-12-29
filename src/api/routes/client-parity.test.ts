/// <reference types="@cloudflare/workers-types" />
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { Hono } from "hono";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { OVERDUE_LIST_LIMIT } from "@/shared/constants/dashboard";
import type { Task, TaskCompletionResponse } from "@/shared/types/api";
import {
  PROJECT_ROLES,
  type ProjectRole,
  WORKSPACE_ROLES,
  type WorkspaceRole,
} from "@/shared/types/roles";
import { useOptionalWorkspace } from "@/web/contexts/WorkspaceContext";
import {
  type ProjectPermissions,
  useProjectPermissions,
  type WorkspacePermissions,
} from "@/web/hooks/use-permissions";
import type { WriteRequest } from "@/web/lib/offline/send-write";
import {
  projectMembersQuery,
  projectTaskGroupsQuery,
  projectTasksQuery,
  type SharedQuery,
  workspaceMembersQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { deleteTaskGroup } from "@/web/lib/writes/task-groups";
import {
  shownInMyTasks,
  shownInOverdue,
  shownInUpcoming,
  splitByDeadline,
} from "@/web/lib/writes/task-lists";
import { completeTask, moveTask } from "@/web/lib/writes/tasks";

import type { AppEnv } from "../env";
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
  type TestUserFixture,
} from "../test-utils";
import api from "./index";

const browser = vi.hoisted(() => {
  vi.stubGlobal("__APP_VERSION__", "test");
  return {
    userId: "",
    sent: [] as { request: unknown; answer: (reply: unknown) => void }[],
  };
});

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map(
      (request) =>
        new Promise((resolve) => {
          browser.sent.push({
            request,
            answer: (data) => resolve({ status: "sent", data }),
          });
        })
    ),
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: browser.userId } } }),
}));

const ME = makeTestUser("parity-me", "Me");
const OWNER = makeTestUser("parity-owner", "Owner");

let d1: D1Database;
let dispose: () => Promise<void>;
let qc: QueryClient;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const person of [ME, OWNER]) await seedUser(d1, person);
});

afterAll(() => dispose());

beforeEach(() => {
  browser.userId = ME.id;
  browser.sent = [];
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  qc.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const server = (user: TestUserFixture) =>
  new Hono<AppEnv>().use("*", fakeAuth(d1, user, { apiToken: null })).route("/api", api);

const ask = (method: string, path: string, body?: unknown, user: TestUserFixture = ME) =>
  sendAndSettle(server(user), jsonRequest(method, path, body));

async function read<T>(path: string): Promise<T> {
  const res = await ask("GET", path);
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
  return res.json<T>();
}

const load = <T>(query: SharedQuery<T>): Promise<T> =>
  qc.fetchQuery({ queryKey: query.queryKey as QueryKey, queryFn: () => read<T>(query.path) });

async function serverPerforms<Reply>(): Promise<Reply> {
  const { request, answer } = browser.sent.shift()!;
  const { method, path, body } = request as WriteRequest;
  const res = await ask(method, path, body);
  expect(res.status).toBe(200);
  const reply = await res.json<Reply>();
  answer(reply);
  return reply;
}

describe("completing, reopening and moving a task", () => {
  type Column = "open" | "done";

  const LAYOUTS: Record<string, Column[]> = {
    "no Done column": ["open", "open"],
    "Done last": ["open", "open", "done"],
    "several Done columns": ["done", "open", "done"],
  };

  type Change = { kind: "complete" | "reopen" } | { kind: "move"; to: number };

  const CASES = Object.entries(LAYOUTS).flatMap(([layout, columns]) =>
    columns.flatMap((_, from) =>
      [false, true].flatMap((completed) => {
        const changes: Change[] = [
          { kind: "complete" },
          { kind: "reopen" },
          ...columns.map((_, to) => ({ kind: "move" as const, to })),
        ];
        return changes.map((change) => {
          const state = completed ? "a completed" : "an open";
          const target = change.kind === "move" ? ` to column ${change.to}` : "";
          const name = `${layout}: ${change.kind} ${state} task in column ${from}${target}`;
          return [name, { columns, from, completed, change }] as const;
        });
      })
    )
  );

  type Case = (typeof CASES)[number][1];

  const placesOf = (tasks: Task[]) =>
    tasks
      .map(({ id, taskGroupId, position, completed, completedAt }) => ({
        id,
        taskGroupId,
        position,
        completed,
        hasCompletionTime: completedAt !== null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));

  let workspaceId: string;

  beforeAll(async () => {
    workspaceId = await seedWorkspace(d1, ME.id);
  });

  async function seedBoard({ columns, from, completed }: Case) {
    const projectId = await seedProject(d1, workspaceId);
    const groups: string[] = [];
    for (const [i, column] of columns.entries()) {
      const group = await seedTaskGroup(d1, projectId, {
        position: `a${i}`,
        isCompletionGroup: column === "done",
      });
      groups.push(group);
      await seedTask(d1, projectId, group, { position: "a3" });
    }
    const id = await seedTask(d1, projectId, groups[from], { position: "a5", completed });
    if (completed) {
      await d1.prepare("UPDATE task SET completedAt = 1000 WHERE id = ?").bind(id).run();
    }
    return { projectId, groups, task: { id, title: "Task", projectId } };
  }

  async function expectPredictionToHold(scenario: Case) {
    const { projectId, groups, task } = await seedBoard(scenario);
    await load(projectTaskGroupsQuery(projectId));
    await load(projectTasksQuery(projectId));

    const { change } = scenario;
    const input = { task, workspaceId };
    void (change.kind === "move"
      ? moveTask.perform(qc, [{ ...input, taskGroupId: groups[change.to], position: "a4" }])
      : completeTask.perform(qc, [{ ...input, complete: change.kind === "complete" }]));
    const predicted = qc.getQueryData(projectTasksQuery(projectId).queryKey)!.tasks;
    await serverPerforms<TaskCompletionResponse>();

    const { tasks } = await read<{ tasks: Task[] }>(projectTasksQuery(projectId).path);
    expect(placesOf(predicted)).toEqual(placesOf(tasks));
  }

  it.each(CASES)("%s", async (_, scenario) => expectPredictionToHold(scenario));
});

describe("deleting a column of three tasks", () => {
  const placesOf = (tasks: Task[]) =>
    tasks
      .map(({ id, taskGroupId, position }) => ({ id, taskGroupId, position }))
      .sort((a, b) => a.id.localeCompare(b.id));

  it.each([
    ["an empty column", []],
    ["a column with tasks", ["a1", "a3"]],
  ])("into %s gives them the server's positions", async (_, alreadyThere) => {
    const workspaceId = await seedWorkspace(d1, ME.id);
    const projectId = await seedProject(d1, workspaceId);
    const from = await seedTaskGroup(d1, projectId, { position: "a0" });
    const to = await seedTaskGroup(d1, projectId, { position: "a1" });
    for (const position of ["a7", "a2", "a5"]) await seedTask(d1, projectId, from, { position });
    for (const position of alreadyThere) await seedTask(d1, projectId, to, { position });
    await load(projectTaskGroupsQuery(projectId));
    await load(projectTasksQuery(projectId));

    void deleteTaskGroup.perform(qc, [
      { group: { id: from, name: "Later", projectId }, targetGroupId: to, workspaceId },
    ]);
    const predicted = qc.getQueryData(projectTasksQuery(projectId).queryKey)!.tasks;
    await serverPerforms();

    const { tasks } = await read<{ tasks: Task[] }>(projectTasksQuery(projectId).path);
    expect(tasks.filter((task) => task.taskGroupId === to)).toHaveLength(3 + alreadyThere.length);
    expect(placesOf(predicted)).toEqual(placesOf(tasks));
  });
});

describe("what each role is offered", () => {
  type Offer = (permissions: ProjectPermissions) => boolean;
  type Ids = Record<"workspaceId" | "projectId" | "groupId" | "emptyGroupId" | "taskId", string>;
  type Probe = { offered: Offer; request: string; body?: unknown };

  const canEditTasks: Offer = (p) => p.canEditTasks;
  const canEditColumns: Offer = (p) => p.canEditColumns;
  const isProjectAdmin: Offer = (p) => p.isProjectAdmin;
  const canManageWorkspace: Offer = (p) => p.canManageWorkspace;

  const WITHHELD_FROM_PROJECT_MEMBERS = ["add a column", "rename a column", "recolour a column"];

  const PROBES_ENDING_WITH_DELETIONS: Record<string, Probe> = {
    "create a task": {
      offered: canEditTasks,
      request: "POST /api/projects/:projectId/tasks",
      body: { title: "New", taskGroupId: ":groupId" },
    },
    "edit a task": {
      offered: canEditTasks,
      request: "PATCH /api/tasks/:taskId",
      body: { title: "Renamed" },
    },
    "move a task": {
      offered: canEditTasks,
      request: "PATCH /api/tasks/:taskId/move",
      body: { taskGroupId: ":groupId", position: "a4" },
    },
    "complete a task": { offered: canEditTasks, request: "POST /api/tasks/:taskId/complete" },
    "reopen a task": { offered: canEditTasks, request: "POST /api/tasks/:taskId/uncomplete" },
    "duplicate a task": { offered: canEditTasks, request: "POST /api/tasks/:taskId/duplicate" },
    "add a subtask": {
      offered: canEditTasks,
      request: "POST /api/tasks/:taskId/subtasks",
      body: { title: "Step" },
    },
    "comment on a task": {
      offered: canEditTasks,
      request: "POST /api/tasks/:taskId/comments",
      body: { body: "Hello" },
    },
    "reorder columns": {
      offered: canEditTasks,
      request: "PATCH /api/task-groups/:groupId/reorder",
      body: { position: "a9" },
    },
    "add a column": {
      offered: canEditColumns,
      request: "POST /api/projects/:projectId/task-groups",
      body: { name: "Later" },
    },
    "rename a column": {
      offered: canEditColumns,
      request: "PATCH /api/task-groups/:groupId",
      body: { name: "Later" },
    },
    "recolour a column": {
      offered: canEditColumns,
      request: "PATCH /api/task-groups/:groupId",
      body: { color: "#ef4444" },
    },
    "change project settings": {
      offered: isProjectAdmin,
      request: "PATCH /api/projects/:projectId",
      body: { name: "Renamed" },
    },
    "add a project member": {
      offered: isProjectAdmin,
      request: "POST /api/projects/:projectId/members",
      body: { userId: OWNER.id, role: "member" },
    },
    "see project webhooks": {
      offered: isProjectAdmin,
      request: "GET /api/projects/:projectId/webhooks",
    },
    "change workspace settings": {
      offered: canManageWorkspace,
      request: "PATCH /api/workspaces/:workspaceId",
      body: { name: "Renamed" },
    },
    "invite someone": {
      offered: canManageWorkspace,
      request: "POST /api/workspaces/:workspaceId/invitations",
      body: { email: "new@example.com", role: "member" },
    },
    "invite an admin": {
      offered: (p) => p.isWorkspaceOwner,
      request: "POST /api/workspaces/:workspaceId/invitations",
      body: { email: "admin@example.com", role: "admin" },
    },
    "see workspace webhooks": {
      offered: canManageWorkspace,
      request: "GET /api/workspaces/:workspaceId/webhooks",
    },
    "see pending invitations": {
      offered: canManageWorkspace,
      request: "GET /api/workspaces/:workspaceId/invitations",
    },
    "delete a task": { offered: canEditTasks, request: "DELETE /api/tasks/:taskId" },
    "delete a column": {
      offered: canEditColumns,
      request: "DELETE /api/task-groups/:emptyGroupId?targetGroupId=:groupId",
    },
    "delete a project": { offered: isProjectAdmin, request: "DELETE /api/projects/:projectId" },
    "delete the workspace": {
      offered: (p) => p.canDeleteWorkspace,
      request: "DELETE /api/workspaces/:workspaceId",
    },
  };

  const ROLE_PAIRS = [...WORKSPACE_ROLES, null].flatMap((workspaceRole) =>
    [...PROJECT_ROLES, null].map((projectRole) => ({ workspaceRole, projectRole }))
  );

  async function seedFor(workspaceRole: WorkspaceRole | null, projectRole: ProjectRole | null) {
    const slug = crypto.randomUUID();
    const workspaceId = await seedWorkspace(d1, workspaceRole === "owner" ? ME.id : OWNER.id, {
      slug,
    });
    if (workspaceRole === "owner") await seedWorkspaceMember(d1, workspaceId, OWNER.id);
    else if (workspaceRole) await seedWorkspaceMember(d1, workspaceId, ME.id, workspaceRole);
    const projectId = await seedProject(d1, workspaceId);
    if (projectRole) await seedProjectMember(d1, projectId, ME.id, projectRole);
    const groupId = await seedTaskGroup(d1, projectId, { position: "a0" });
    const taskId = await seedTask(d1, projectId, groupId);
    const emptyGroupId = await seedTaskGroup(d1, projectId, { position: "a1" });
    return { slug, workspaceId, projectId, groupId, emptyGroupId, taskId };
  }

  async function permissionsShown(slug: string, { workspaceId, projectId }: Ids) {
    await load(workspacesQuery());
    for (const query of [
      workspaceQuery(workspaceId),
      workspaceMembersQuery(workspaceId),
      projectMembersQuery(projectId),
    ]) {
      await load(query as SharedQuery<unknown>).catch(() => undefined);
    }

    let shown: ProjectPermissions | null = null;
    const Inside = () => {
      shown = useProjectPermissions(projectId);
      return null;
    };
    const Workspace = () => (useOptionalWorkspace() ? createElement(Inside) : null);
    const page = createElement(Route, {
      path: "/w/:workspaceSlug",
      element: createElement(Workspace),
    });
    renderToString(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          { initialEntries: [`/w/${slug}`] },
          createElement(Routes, null, page)
        )
      )
    );
    return shown as ProjectPermissions | null;
  }

  const withIds = (text: string, ids: Ids) =>
    text.replace(/:(\w+Id)\b/g, (_, name: string) => ids[name as keyof Ids]);

  async function isAllowed({ request, body }: Omit<Probe, "offered">, ids: Ids): Promise<boolean> {
    const [method, path] = request.split(" ");
    const filled = body && (JSON.parse(withIds(JSON.stringify(body), ids)) as unknown);
    const res = await ask(method, withIds(path, ids), filled);
    if (!res.ok) expect({ request, status: res.status }).toEqual({ request, status: 403 });
    return res.ok;
  }

  it.each(ROLE_PAIRS)(
    "is never refused to a workspace $workspaceRole who is a project $projectRole",
    async ({ workspaceRole, projectRole }) => {
      const { slug, ...ids } = await seedFor(workspaceRole, projectRole);
      const shown = await permissionsShown(slug, ids);

      const offeredButRefused: string[] = [];
      const withheld: string[] = [];
      for (const [action, probe] of Object.entries(PROBES_ENDING_WITH_DELETIONS)) {
        const offered = shown !== null && probe.offered(shown);
        const allowed = await isAllowed(probe, ids);
        if (offered && !allowed) offeredButRefused.push(action);
        if (allowed && !offered) withheld.push(action);
      }
      expect(offeredButRefused).toEqual([]);
      const isPlainProjectMember = workspaceRole === "member" && projectRole === "member";
      expect(withheld).toEqual(isPlainProjectMember ? WITHHELD_FROM_PROJECT_MEMBERS : []);
    }
  );

  it.each(
    WORKSPACE_ROLES.flatMap((workspaceRole) =>
      [true, false].map((allowMemberProjectCreation) => ({
        workspaceRole,
        allowMemberProjectCreation,
      }))
    )
  )(
    "lets a workspace $workspaceRole create projects alike when members may: $allowMemberProjectCreation",
    async ({ workspaceRole, allowMemberProjectCreation }) => {
      const { slug, ...ids } = await seedFor(workspaceRole, null);
      await d1
        .prepare("UPDATE workspace SET policy = ? WHERE id = ?")
        .bind(JSON.stringify({ allowMemberProjectCreation }), ids.workspaceId)
        .run();

      const shown: WorkspacePermissions | null = await permissionsShown(slug, ids);
      const request = "POST /api/workspaces/:workspaceId/projects";
      expect(shown?.canCreateProject).toBe(await isAllowed({ request, body: { name: "P" } }, ids));
    }
  );
});

describe("which tasks each dashboard list shows", () => {
  type Row = { id: string; dueDate: string | null };
  type Buckets = Record<string, Row[]>;
  type OverdueList = { overdueTasks: Row[] };
  type ProjectLists = OverdueList & { upcomingTasks: Row[] };

  const TODAY = "2026-03-11";
  const DUE = {
    "no-date": null,
    "last-year": "2025-03-11",
    yesterday: "2026-03-10",
    today: TODAY,
    "a-today-18:00": `${TODAY}T18:00:00.000Z`,
    "z-today-08:00": `${TODAY}T08:00:00.000Z`,
    tomorrow: "2026-03-12",
    "next-week": "2026-03-18",
    "in-two-weeks": "2026-03-25",
    "end-of-month": "2026-03-31",
    "in-30-days": "2026-04-10",
    "in-31-days": "2026-04-11",
  };
  const WS = "parity-lists";
  const PROJECT = "parity-lists-project";
  const dashboard = (list: string) => `/api/workspaces/${WS}/dashboard${list}`;

  beforeAll(async () => {
    await seedWorkspace(d1, ME.id, { id: WS, slug: WS });
    await seedProject(d1, WS, { id: PROJECT });
    const group = await seedTaskGroup(d1, PROJECT);
    for (const [id, day] of Object.entries(DUE)) {
      const dueDate = day ? new Date(day) : undefined;
      await seedTask(d1, PROJECT, group, { id, assigneeId: ME.id, dueDate });
    }
  });

  const setNow = (now: string) => vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });

  describe.each([
    { now: `${TODAY}T00:00:00.000Z`, zone: "America/Los_Angeles" },
    { now: `${TODAY}T12:00:00.000Z`, zone: "UTC" },
    { now: `${TODAY}T23:59:59.999Z`, zone: "Pacific/Kiritimati" },
  ])("with no edits, at $now in $zone", ({ now, zone }) => {
    beforeEach(() => {
      vi.stubEnv("TZ", zone);
      setNow(now);
    });

    it("shows the server's My Tasks", async () => {
      const { tasks } = await read<{ tasks: Row[] }>(dashboard("/my-tasks"));
      expect(shownInMyTasks(tasks, ME.id)).toEqual(tasks);
      expect(tasks).toHaveLength(Object.keys(DUE).length);
    });

    it("shows the server's Upcoming groups", async () => {
      const { buckets } = await read<{ buckets: Buckets }>(dashboard("/upcoming"));
      const rows = Object.values(buckets).flat();
      expect(shownInUpcoming(rows)).toEqual(buckets);
      expect(Object.values(buckets).every((group) => group.length > 0)).toBe(true);
    });

    it("shows the server's Overdue lists and next 30 days", async () => {
      const project = await read<ProjectLists>(`/api/projects/${PROJECT}/dashboard`);
      const { overdueTasks } = await read<OverdueList>(dashboard(""));
      expect(shownInOverdue(overdueTasks)).toEqual(overdueTasks);
      expect(splitByDeadline(project)).toEqual({
        overdue: project.overdueTasks,
        upcoming: project.upcomingTasks,
      });
      for (const rows of [overdueTasks, project.overdueTasks]) expect(rows).toHaveLength(2);
      expect(project.upcomingTasks).toHaveLength(8);
    });
  });

  it("cuts both Overdue lists at the length the dashboards take for a cut one", async () => {
    const ws = "parity-overdue";
    const projectId = "parity-overdue-project";
    await seedWorkspace(d1, ME.id, { id: ws, slug: ws });
    await seedProject(d1, ws, { id: projectId });
    const group = await seedTaskGroup(d1, projectId);
    const dueDate = new Date("2026-03-01");
    for (let i = 0; i <= OVERDUE_LIST_LIMIT; i++) {
      await seedTask(d1, projectId, group, { id: `overdue-${i}`, dueDate });
    }
    for (const path of [
      `/api/workspaces/${ws}/dashboard`,
      `/api/projects/${projectId}/dashboard`,
    ]) {
      expect((await read<OverdueList>(path)).overdueTasks).toHaveLength(OVERDUE_LIST_LIMIT);
    }
  });

  it.each(["active", "archived"] as const)(
    "leaves the next occurrence in an %s project to the dashboards' reload",
    async (status) => {
      setNow(`${TODAY}T12:00:00.000Z`);
      const workspaceId = await seedWorkspace(d1, ME.id);
      const projectId = await seedProject(d1, workspaceId, { status });
      const group = await seedTaskGroup(d1, projectId);
      const due = { assigneeId: ME.id, dueDate: new Date(TODAY) };
      const id = await seedTask(d1, projectId, group, due);
      await seedTask(d1, projectId, group, due);
      await d1
        .prepare("UPDATE task SET recurrence_rule = ?, recurrence_series_id = ? WHERE id = ?")
        .bind(JSON.stringify({ frequency: "weekly", interval: 1 }), id, id)
        .run();
      await load(projectTasksQuery(projectId));
      const root = `/api/workspaces/${workspaceId}/dashboard`;
      const { workspaces, projects } = queryKeys;
      const onePage = <T>(page: T) => ({ pages: [page], pageParams: [undefined] });
      const mine = await read(`${root}/my-tasks`);
      const dashboards = new Map<QueryKey, unknown>([
        [workspaces.dashboard(workspaceId), await read(root)],
        [workspaces.dashboardMyTasks(workspaceId), onePage(mine)],
        [workspaces.dashboardMyTasksPreview(workspaceId), mine],
        [workspaces.dashboardUpcoming(workspaceId), onePage(await read(`${root}/upcoming`))],
        [projects.dashboard(projectId), await read(`/api/projects/${projectId}/dashboard`)],
      ]);
      for (const [key, data] of dashboards) qc.setQueryData(key, data);

      const completing = completeTask.perform(qc, [
        { task: { id, title: "Water", projectId }, workspaceId, complete: true },
      ]);
      const { nextRecurringTask } = await serverPerforms<TaskCompletionResponse>();
      await completing;

      const next = nextRecurringTask!.id;
      const { tasks } = qc.getQueryData(projectTasksQuery(projectId).queryKey)!;
      expect(tasks.map((task) => task.id)).toContain(next);
      for (const key of dashboards.keys()) {
        expect(JSON.stringify(qc.getQueryData(key))).not.toContain(next);
      }
    }
  );
});
