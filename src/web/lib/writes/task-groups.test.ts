import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/web/lib/api/client";
import { projectTaskGroupsQuery, projectTasksQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { dueDateInDays, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import {
  createTaskGroup,
  deleteTaskGroup,
  editTaskGroup,
  reorderTaskGroup,
  type TaskGroupInput,
} from "./task-groups";
import { editTask } from "./tasks";

const outbox = vi.hoisted(() => ({
  requests: [] as unknown[],
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map((request) => {
      outbox.requests.push(request);
      return new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }));
    }),
}));

const P = "proj-1";
const GROUPS = projectTaskGroupsQuery(P).queryKey;
const TASKS = projectTasksQuery(P).queryKey;
const FILTER = queryKeys.workspaces.taskGroups("ws-1", [P]);
const PROJECT = queryKeys.projects.dashboard(P);

const todo = taskGroupFixture({ id: "todo", name: "To Do", position: "a1", taskCount: 500 });
const doing = taskGroupFixture({ id: "doing", name: "Doing", position: "a2", taskCount: 1 });
const existing = taskFixture({ id: "d-1", taskGroupId: "doing", position: "a7" });
const tasks = Array.from({ length: 500 }, (_, i) =>
  taskFixture({
    id: `t-${i}`,
    taskGroupId: "todo",
    position: `b${String(i).padStart(3, "0")}V`,
    dueDate: dueDateInDays(3),
  })
);
const input: TaskGroupInput = { group: todo, workspaceId: "ws-1" };

let qc: QueryClient;
const cacheNow = () => [GROUPS, TASKS, FILTER, PROJECT].map((key) => qc.getQueryData(key));
const groups = () => qc.getQueryData(GROUPS)?.taskGroups;
const refuse = async (performing: Promise<unknown>) => {
  outbox.answers.shift()?.reject(new ApiError(403, "Admins only"));
  await performing;
};

beforeEach(() => {
  outbox.requests = [];
  outbox.answers = [];
  qc = new QueryClient();
  qc.setQueryData(GROUPS, { taskGroups: [todo, doing] });
  qc.setQueryData(TASKS, { tasks: [...tasks, existing] });
  qc.setQueryData(FILTER, { taskGroups: [todo, doing] });
  qc.setQueryData(PROJECT, {
    overdueTasks: [],
    upcomingTasks: [{ ...tasks[1], taskGroupName: "To Do" }],
  });
});

describe("editing a column", () => {
  it("renames it wherever it is shown, and back when refused", async () => {
    const before = cacheNow();
    const performing = editTaskGroup.perform(qc, [{ ...input, fields: { name: "Backlog" } }]);
    expect(groups()?.[0].name).toBe("Backlog");
    for (const key of [FILTER, PROJECT]) {
      expect(JSON.stringify(qc.getQueryData(key))).toContain("Backlog");
    }
    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("reorders, and back when refused", async () => {
    const performing = reorderTaskGroup.perform(qc, [{ ...input, position: "a3" }]);
    expect(groups()?.[0].position).toBe("a3");
    await refuse(performing);
    expect(groups()?.[0].position).toBe("a1");
  });
});

describe("creating a column", () => {
  const group = { id: "new", name: "Review", projectId: P };
  const create = () => createTaskGroup.perform(qc, [{ group, workspaceId: "ws-1" }]);

  it("adds it last and takes the server's position", async () => {
    const performing = create();
    const created = groups()?.[2];
    expect(created).toMatchObject({ name: "Review", color: null, isCompletionGroup: false });
    expect(created && created.position > doing.position).toBe(true);

    const taskGroup = taskGroupFixture({ ...group, position: "a9" });
    outbox.answers.shift()?.resolve({ status: "sent", data: { taskGroup } });
    await performing;
    expect(groups()?.[2]).toMatchObject({ position: "a9", taskCount: 0 });
  });

  it("disappears when refused", async () => {
    await refuse(create());
    expect(groups()).toEqual([todo, doing]);
  });
});

describe("deleting a column of 500 tasks", () => {
  const remove = () => deleteTaskGroup.perform(qc, [{ ...input, targetGroupId: "doing" }]);
  const inDoing = () =>
    qc
      .getQueryData(TASKS)
      ?.tasks.filter((task) => task.taskGroupId === "doing")
      .sort((a, b) => (a.position < b.position ? -1 : 1))
      .map((task) => task.id);

  it("moves them after the target's own tasks, in order", () => {
    void remove();
    expect(outbox.requests).toMatchObject([
      { method: "DELETE", path: "/api/task-groups/todo?targetGroupId=doing" },
    ]);
    expect(groups()).toEqual([{ ...doing, taskCount: 501 }]);
    expect(inDoing()).toEqual(["d-1", ...tasks.map((task) => task.id)]);
    expect(JSON.stringify(qc.getQueryData(PROJECT))).toContain('"taskGroupName":"Doing"');
    expect(JSON.stringify(qc.getQueryData(FILTER))).not.toContain("todo");
  });

  it("puts the column and its tasks back when refused, keeping an edit made since", async () => {
    const before = cacheNow();
    const performing = remove();
    void editTask.perform(qc, [
      { task: tasks[0], workspaceId: "ws-1", fields: { title: "Renamed" } },
    ]);
    await refuse(performing);

    const renamed = { ...tasks[0], title: "Renamed" };
    expect(cacheNow()).toEqual([
      before[0],
      { tasks: [renamed, ...tasks.slice(1), existing] },
      ...before.slice(2),
    ]);
  });
});
