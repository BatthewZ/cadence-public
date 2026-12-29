import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "@/shared/types/api";
import { ApiError } from "@/web/lib/api/client";
import { projectTaskGroupsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { taskDetailFixture, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import { shownInMyTasks, shownInOverdue, shownInUpcoming, splitByDeadline } from "./task-lists";
import {
  assignTask,
  completeTask,
  createTask,
  deleteTask,
  editTask,
  moveTask,
  type TaskEdit,
  type TaskInput,
} from "./tasks";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map(() => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))),
}));

const WS = "ws-1";
const P = "proj-1";
const LIST = projectTasksQuery(P).queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const MINE = queryKeys.workspaces.dashboardMyTasks(WS, "week", [], [], {});
const MINE_ALL = queryKeys.workspaces.dashboardMyTasks(WS, "all", [], [], {});
const PREVIEW = queryKeys.workspaces.dashboardMyTasksPreview(WS);
const UPCOMING = queryKeys.workspaces.dashboardUpcoming(WS);
const WORKSPACE = queryKeys.workspaces.dashboard(WS);
const PROJECT = queryKeys.projects.dashboard(P);

const report = taskFixture({
  id: "t-1",
  title: "Report",
  taskGroupId: "todo",
  position: "a5",
  priority: "low",
  dueDate: "2026-03-04T00:00:00.000Z",
  assigneeId: "user-1",
  assigneeName: "Ada",
  assigneeAvatarUrl: "/ada.png",
});
const doneTask = taskFixture({ id: "d-1", taskGroupId: "done", position: "a5", completed: true });

const GROUPS = [
  taskGroupFixture({ id: "done", name: "Done", position: "a3", isCompletionGroup: true }),
  taskGroupFixture({ id: "todo", name: "To Do", position: "a1" }),
  taskGroupFixture({ id: "doing", name: "Doing", position: "a2" }),
];

const summary = (task: Task) => ({
  id: task.id,
  title: task.title,
  completed: task.completed,
  priority: task.priority,
  dueDate: task.dueDate,
  projectId: P,
  projectName: "Launch",
  taskGroupId: task.taskGroupId,
  taskGroupName: "To Do",
});
const later = summary(
  taskFixture({ id: "z-9", title: "Other", dueDate: "2026-03-06T00:00:00.000Z" })
);

let qc: QueryClient;
const input: TaskInput = { task: report, workspaceId: WS };
const settle = async (performing: Promise<unknown>, reply: unknown) => {
  outbox.answers.shift()?.resolve({ status: "sent", data: reply });
  await performing;
};
const refuse = async (performing: Promise<unknown>, index = 0) => {
  outbox.answers.splice(index, 1)[0].reject(new ApiError(403, "No"));
  await performing;
};

const listed = (id = "t-1") => qc.getQueryData(LIST)?.tasks.find((t) => t.id === id);
const detail = () => qc.getQueryData(DETAIL)?.task;
const cacheNow = () =>
  [LIST, DETAIL, MINE, MINE_ALL, PREVIEW, UPCOMING, WORKSPACE, PROJECT].map((key) =>
    qc.getQueryData<unknown>(key)
  );
type Summary = ReturnType<typeof summary>;
type Pages<Page> = { pages: Page[] };
const read = <T>(key: readonly unknown[]) => qc.getQueryData<T>(key)!;
const ids = (tasks: { id: string }[]) => tasks.map((task) => task.id);
const mine = () =>
  ids(
    shownInMyTasks(
      read<Pages<{ tasks: Summary[] }>>(MINE).pages.flatMap((page) => page.tasks),
      "user-1"
    )
  );
const preview = () => ids(shownInMyTasks(read<{ tasks: Summary[] }>(PREVIEW).tasks, "user-1"));
const upcoming = () =>
  shownInUpcoming(
    read<Pages<{ buckets: Record<string, Summary[]> }>>(UPCOMING).pages.flatMap((page) =>
      Object.values(page.buckets).flat()
    )
  );
const overdue = () =>
  ids(shownInOverdue(read<{ overdueTasks: Summary[] }>(WORKSPACE).overdueTasks));
const deadlines = () =>
  ids(
    splitByDeadline(read<{ upcomingTasks: Summary[]; overdueTasks: Summary[] }>(PROJECT)).upcoming
  );
const everyDashboardList = () => [
  ...mine(),
  ...preview(),
  ...Object.values(upcoming()).flatMap(ids),
  ...overdue(),
  ...deadlines(),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-04T10:00:00.000Z") });
  outbox.answers = [];
  qc = new QueryClient();
  qc.setQueryData(projectTaskGroupsQuery(P).queryKey, { taskGroups: GROUPS });
  qc.setQueryData(LIST, { tasks: [report, doneTask] });
  qc.setQueryData(DETAIL, {
    task: taskDetailFixture({ ...report, subtasks: [], commentCount: 0, labels: [] }),
  });
  const page = { tasks: [summary(report), later], nextCursor: null };
  qc.setQueryData(MINE, { pages: [page], pageParams: [undefined] });
  qc.setQueryData(MINE_ALL, { pages: [page], pageParams: [undefined] });
  qc.setQueryData(PREVIEW, page);
  qc.setQueryData(UPCOMING, {
    pages: [{ buckets: { today: [summary(report)], this_week: [later] }, nextCursor: null }],
    pageParams: [undefined],
  });
  qc.setQueryData(WORKSPACE, {
    overdueTasks: [
      {
        ...summary(report),
        dueDate: "2026-03-01T00:00:00.000Z",
        assigneeName: "Ada",
        assigneeImage: "/ada.png",
      },
    ],
  });
  qc.setQueryData(PROJECT, { upcomingTasks: [summary(report)], overdueTasks: [] });
});

afterEach(() => {
  qc.clear();
  vi.useRealTimers();
});

describe("every cached copy of the task", () => {
  it("shows an edit at once and gets its own value back when refused", async () => {
    const before = cacheNow();
    const performing = editTask.perform(qc, [{ ...input, fields: { title: "Renamed" } }]);

    expect(listed()?.title).toBe("Renamed");
    expect(detail()?.title).toBe("Renamed");
    for (const copy of cacheNow()) expect(JSON.stringify(copy)).toContain("Renamed");

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("changes assignee name and avatar together, and leaves My Tasks when handed over", async () => {
    const before = cacheNow();
    const assignee = { id: "user-2", name: "Bob", image: "/bob.png" };
    const performing = assignTask.perform(qc, [{ ...input, assignee }]);

    expect(listed()).toMatchObject({
      assigneeId: "user-2",
      assigneeName: "Bob",
      assigneeAvatarUrl: "/bob.png",
    });
    expect(qc.getQueryData(WORKSPACE)).toMatchObject({
      overdueTasks: [{ assigneeName: "Bob", assigneeImage: "/bob.png" }],
    });
    expect(mine()).toEqual(["z-9"]);

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("takes an unassigned task out of My Tasks, and puts it back when refused", async () => {
    const before = cacheNow();
    const performing = assignTask.perform(qc, [{ ...input, assignee: null }]);
    expect(mine()).toEqual(["z-9"]);
    expect(preview()).toEqual(["z-9"]);

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("clears the avatar with the assignee", () => {
    void assignTask.perform(qc, [{ ...input, assignee: null }]);
    expect(listed()).toMatchObject({
      assigneeId: null,
      assigneeName: null,
      assigneeAvatarUrl: null,
    });
  });

  it("regroups the workspace's upcoming tasks when the due date changes", () => {
    void editTask.perform(qc, [{ ...input, fields: { dueDate: "2026-03-10" } }]);
    expect(upcoming().today).toEqual([]);
    expect(ids(upcoming().next_week)).toEqual(["t-1"]);
  });

  it("drops a deleted task everywhere and puts it back in place when refused", async () => {
    const before = cacheNow();
    const performing = deleteTask.perform(qc, [input]);
    expect(listed()).toBeUndefined();
    expect(mine()).toEqual(["z-9"]);
    expect(upcoming().today).toEqual([]);

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("leaves queries that were never loaded unloaded", () => {
    qc.removeQueries({ queryKey: LIST, exact: true });
    void editTask.perform(qc, [{ ...input, fields: { title: "Renamed" } }]);
    expect(qc.getQueryData(LIST)).toBeUndefined();
  });
});

describe("two edits in flight", () => {
  const priority = (value: Task["priority"]) =>
    editTask.perform(qc, [{ ...input, fields: { priority: value } }]);

  it("a refusal undoes its own field and keeps the later edit of another", async () => {
    const first = priority("high");
    void editTask.perform(qc, [{ ...input, fields: { title: "Renamed" } }]);
    await refuse(first);
    expect(listed()).toMatchObject({ priority: "low", title: "Renamed" });
    expect(detail()).toMatchObject({ priority: "low", title: "Renamed" });
  });

  it("a refusal keeps a later edit of the same field", async () => {
    const first = priority("high");
    void priority("urgent");
    await refuse(first);
    expect(listed()?.priority).toBe("urgent");
  });

  it("an earlier reply doesn't paint over a later edit", async () => {
    const first = priority("high");
    void priority("urgent");
    await settle(first, { task: { ...report, priority: "high", title: "Report" } });
    expect(listed()?.priority).toBe("urgent");
  });

  it("a reply repairs a change a slow refetch had painted over", async () => {
    const first = priority("high");
    qc.setQueryData(LIST, { tasks: [report, doneTask] });
    await settle(first, { task: { ...report, priority: "high" } });
    expect(listed()?.priority).toBe("high");
  });
});

describe("completing, reopening and moving", () => {
  const complete = (value: boolean) => completeTask.perform(qc, [{ ...input, complete: value }]);
  const move = (taskGroupId: string, position = "a0") =>
    moveTask.perform(qc, [{ ...input, taskGroupId, position }]);

  it("a tick and a drag to Done change the task alike, but for the drop position", () => {
    void complete(true);
    const ticked = listed();
    qc.setQueryData(LIST, { tasks: [report, doneTask] });
    void move("done", "a0");
    const dragged = listed();

    expect(ticked).toMatchObject({
      completed: true,
      completedAt: "2026-03-04T10:00:00.000Z",
      taskGroupId: "done",
    });
    expect({ ...dragged, position: null }).toEqual({ ...ticked, position: null });
    expect(ticked && ticked.position < doneTask.position).toBe(true);
  });

  it("reopening by tick and by drag change the task alike", () => {
    const completed = { ...report, taskGroupId: "done", completed: true, completedAt: "x" };
    qc.setQueryData(LIST, { tasks: [completed] });
    void complete(false);
    const ticked = listed();
    qc.setQueryData(LIST, { tasks: [completed] });
    void move("todo");

    expect(ticked).toMatchObject({ completed: false, completedAt: null, taskGroupId: "todo" });
    expect({ ...listed(), position: null }).toEqual({ ...ticked, position: null });
  });

  it("reordering a ticked task within an ordinary column keeps it completed", () => {
    qc.setQueryData(LIST, { tasks: [{ ...report, completed: true, completedAt: "x" }] });
    void move("todo", "a9");
    expect(listed()).toMatchObject({ completed: true, completedAt: "x", position: "a9" });
  });

  it("leaves the lists of open tasks and comes back when refused", async () => {
    const before = cacheNow();
    const performing = complete(true);
    expect(mine()).toEqual(["z-9"]);
    expect(upcoming().today).toEqual([]);
    expect(preview()).toEqual(["z-9"]);
    expect(overdue()).toEqual([]);
    expect(deadlines()).toEqual([]);
    expect(detail()).toMatchObject({ completed: true, taskGroupId: "done" });

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("only completion changes when the project was never loaded", () => {
    qc.removeQueries({ queryKey: queryKeys.projects.detail(P) });
    void complete(true);
    expect(detail()).toMatchObject({ completed: true, taskGroupId: "todo", position: "a5" });
    expect(mine()).toEqual(["z-9"]);
  });

  const next = taskFixture({
    ...report,
    id: "t-2",
    title: "Report",
    dueDate: "2026-03-11T00:00:00.000Z",
    assigneeName: undefined,
    assigneeAvatarUrl: undefined,
    recurrenceParentId: "t-1",
  });
  const reply = {
    task: { ...report, completed: true, taskGroupId: "done", position: "a1" },
    nextRecurringTask: next,
  };

  it.each([
    ["ticking", () => complete(true)],
    ["dragging", () => move("done")],
  ])("%s a recurring task shows its next occurrence in the project only", async (_, perform) => {
    await settle(perform(), reply);

    expect(listed("t-2")).toMatchObject({
      taskGroupId: "todo",
      assigneeName: "Ada",
      assigneeAvatarUrl: "/ada.png",
    });
    expect(everyDashboardList()).not.toContain("t-2");
    expect(everyDashboardList()).toContain("z-9");
  });

  it.each([
    ["ticking a ticked task", true],
    ["reopening an open task", false],
  ])("%s changes nothing", async (_, completed) => {
    const task = { ...report, completed };
    qc.setQueryData(LIST, { tasks: [task, doneTask] });
    qc.setQueryData(DETAIL, { task: taskDetailFixture(task) });
    const before = cacheNow();
    const performing = complete(completed);
    expect(cacheNow()).toEqual(before);
    await settle(performing, { task });
    expect(cacheNow()).toEqual(before);
  });

  it("reopening removes the occurrence the server deleted from every list", async () => {
    await settle(complete(true), reply);
    await settle(complete(false), { task: report, removedRecurringTaskId: "t-2" });
    for (const copy of cacheNow()) expect(JSON.stringify(copy)).not.toContain("t-2");
    expect(listed()).toMatchObject({ completed: false, taskGroupId: "todo" });
  });
});

describe("a task that leaves the dashboard lists and belongs again", () => {
  const complete = (value: boolean) => completeTask.perform(qc, [{ ...input, complete: value }]);
  const assign = (id: string) => assignTask.perform(qc, [{ ...input, assignee: { id, name: id } }]);
  const edit = (fields: TaskEdit) => editTask.perform(qc, [{ ...input, fields }]);

  it("ticked, then reopened, is back in every list", () => {
    const before = everyDashboardList();
    void complete(true);
    expect(everyDashboardList()).not.toContain("t-1");
    void complete(false);
    expect(everyDashboardList()).toEqual(before);
    expect(listed()).toMatchObject({ completed: false });
  });

  it("is in the group of a due date set after clearing it", () => {
    void edit({ dueDate: null });
    expect(Object.values(upcoming()).flatMap(ids)).toEqual(["z-9"]);
    expect(deadlines()).toEqual([]);
    void edit({ dueDate: "2026-03-10" });
    expect(ids(upcoming().next_week)).toEqual(["t-1"]);
    expect(deadlines()).toEqual(["t-1"]);
  });

  it("takes its place by date among the tasks of its new group", () => {
    void edit({ dueDate: "2026-03-07" });
    expect(ids(upcoming().this_week)).toEqual(["z-9", "t-1"]);
  });

  it("moves between Overdue and the lists of its new date", () => {
    void edit({ dueDate: "2026-04-01" });
    expect(overdue()).toEqual([]);
    expect(ids(upcoming().later)).toEqual(["t-1"]);
    void edit({ dueDate: "2026-03-03" });
    expect(overdue()).toEqual(["t-1"]);
    expect(deadlines()).toEqual([]);
    expect(ids(upcoming().overdue)).toEqual(["t-1"]);
  });

  it("handed over, then taken back, is in My Tasks", () => {
    void assign("user-2");
    expect(mine()).toEqual(["z-9"]);
    expect(preview()).toEqual(["z-9"]);
    void assign("user-1");
    expect(mine()).toEqual(["t-1", "z-9"]);
    expect(preview()).toEqual(["t-1", "z-9"]);
  });

  it("stays out of every list when deleted before its assignment is refused", async () => {
    const assigning = assign("user-2");
    void deleteTask.perform(qc, [input]);
    await refuse(assigning);
    expect(everyDashboardList()).not.toContain("t-1");
    expect(listed()).toBeUndefined();
  });

  it("keeps a later rename in every list when its tick is refused", async () => {
    const before = everyDashboardList();
    const ticking = complete(true);
    void edit({ title: "Later" });
    await refuse(ticking);
    expect(everyDashboardList()).toEqual(before);
    for (const copy of cacheNow()) {
      expect(JSON.stringify(copy)).toContain("Later");
      expect(JSON.stringify(copy)).not.toContain("Report");
    }
  });
});

describe("creating a task", () => {
  const create = () =>
    createTask.perform(qc, [
      {
        task: { id: "new-1", title: "Draft", projectId: P },
        workspaceId: WS,
        taskGroupId: "done",
        creator: { id: "user-1", name: "Ada" },
        assignToCreator: true,
      },
    ]);
  const NEW_DETAIL = taskQuery("new-1").queryKey;

  it("adds it last in its column, completed in a Done column, and openable at once", () => {
    void create();
    const created = listed("new-1");
    expect(created).toMatchObject({ completed: true, assigneeName: "Ada", taskGroupId: "done" });
    expect(created && created.position > doneTask.position).toBe(true);
    expect(qc.getQueryData(NEW_DETAIL)?.task).toMatchObject({ title: "Draft", subtasks: [] });
  });

  it("keeps a rename made before the server answered", async () => {
    const creating = create();
    const task = { id: "new-1", title: "Draft", projectId: P };
    void editTask.perform(qc, [{ task, workspaceId: WS, fields: { title: "Final" } }]);
    await settle(creating, { task: { ...report, id: "new-1", title: "Draft", position: "zz" } });
    expect(listed("new-1")).toMatchObject({ title: "Final", position: "zz" });
  });

  it("disappears when refused", async () => {
    await refuse(create());
    expect(listed("new-1")).toBeUndefined();
    expect(qc.getQueryData(NEW_DETAIL)).toBeUndefined();
  });
});
