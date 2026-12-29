import { hashKey, QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { projectTaskGroupsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { taskDetailFixture, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import {
  addRow,
  changeRow,
  detailIn,
  listIn,
  listsUnder,
  removeRow,
  type RowCopy,
  rowsIn,
} from "./cached-rows";
import { editTask } from "./tasks";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map(() => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))),
}));

const GROUPS = projectTaskGroupsQuery("proj-1").queryKey;
const FILTERS = ["workspaces", "ws-1", "task-groups"];
const FILTER_A = [...FILTERS, "proj-1"];
const FILTER_B = [...FILTERS, "proj-1,proj-2"];
const DASHBOARD = ["workspaces", "ws-1", "dashboard"];
const groups = ["a", "b", "c", "d"].map((id) => taskGroupFixture({ id, name: id.toUpperCase() }));

interface CardRow {
  id: string;
  groupId: string;
  groupName: string;
}

const shownOnCards: RowCopy = {
  edit: (qc, change) =>
    qc.setQueryData<CardRow[]>(DASHBOARD, (cards) =>
      cards?.map((card) => {
        const shown = { id: card.groupId, name: card.groupName };
        const [next] = change([shown], `${hashKey(DASHBOARD)}:${card.id}`) as (typeof shown)[];
        return !next || next.name === card.groupName ? card : { ...card, groupName: next.name };
      })
    ),
};

const everywhere = rowsIn<(typeof groups)[number]>(
  listIn(GROUPS, "taskGroups"),
  listsUnder(FILTERS, "taskGroups"),
  shownOnCards
);
const listOnly = rowsIn<(typeof groups)[number]>(listIn(GROUPS, "taskGroups"));

let qc: QueryClient;

const listed = () => qc.getQueryData(GROUPS)?.taskGroups;
const ids = () => listed()?.map(({ id }) => id);
const rowNamed = (id: string) => listed()?.find((row) => row.id === id);
const cacheNow = () => [GROUPS, FILTER_A, FILTER_B, DASHBOARD].map((key) => qc.getQueryData(key));

beforeEach(() => {
  qc = new QueryClient();
  qc.setQueryData(GROUPS, { taskGroups: groups });
  qc.setQueryData(FILTER_A, { taskGroups: groups });
  qc.setQueryData(FILTER_B, { taskGroups: groups.slice(0, 2) });
  qc.setQueryData<CardRow[]>(DASHBOARD, [
    { id: "t-1", groupId: "a", groupName: "A" },
    { id: "t-2", groupId: "b", groupName: "B" },
    { id: "t-3", groupId: "a", groupName: "A" },
  ]);
});

describe("changeRow", () => {
  it("changes every copy, whatever its shape, and puts each back when undone", () => {
    const before = cacheNow();
    const change = changeRow(qc, everywhere, "a", { name: "Doing", color: "#000000" });
    expect(listed()?.[0]).toMatchObject({ name: "Doing", color: "#000000" });
    expect(cacheNow().map((copy) => JSON.stringify(copy).includes("Doing"))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(qc.getQueryData<CardRow[]>(DASHBOARD)?.map((card) => card.groupName)).toEqual([
      "Doing",
      "B",
      "Doing",
    ]);
    change.undo();
    expect(cacheNow()).toEqual(before);
  });

  it("changes a row held on its own", () => {
    const key = taskQuery("t-1").queryKey;
    qc.setQueryData(key, { task: taskDetailFixture({ id: "t-1", title: "Report" }) });
    const task = rowsIn<{ id: string; title: string }>(detailIn(key, "task"));
    const change = changeRow(qc, task, "t-1", { title: "Renamed" });
    expect(qc.getQueryData(key)?.task.title).toBe("Renamed");
    change.undo();
    expect(qc.getQueryData(key)?.task.title).toBe("Report");
    changeRow(qc, task, "t-2", { title: "Another task" });
    expect(qc.getQueryData(key)?.task.title).toBe("Report");
  });

  it("undoes only its own fields, and not one written again since", () => {
    const rename = changeRow(qc, everywhere, "a", { name: "Doing" });
    const recolour = changeRow(qc, everywhere, "a", { color: "#000000" });
    changeRow(qc, everywhere, "a", { color: "#ffffff" });
    rename.undo();
    recolour.undo();
    expect(rowNamed("a")).toMatchObject({ name: "A", color: "#ffffff" });
  });

  it("keeps a later write of the very same value", () => {
    const first = changeRow(qc, everywhere, "a", { name: "Doing" });
    changeRow(qc, everywhere, "a", { name: "Doing" });
    first.undo();
    expect(rowNamed("a")?.name).toBe("Doing");
  });

  it("goes back to the saved value when two in a row are refused", () => {
    const before = cacheNow();
    const first = changeRow(qc, everywhere, "a", { name: "Doing" });
    const second = changeRow(qc, everywhere, "a", { name: "Later", color: "#000000" });
    const third = changeRow(qc, everywhere, "a", { name: "Last" });
    first.undo();
    second.undo();
    expect(rowNamed("a")).toMatchObject({ name: "Last", color: groups[0].color });
    third.undo();
    expect(cacheNow()).toEqual(before);
  });

  it("goes back to what the server saved for the one before it", () => {
    const first = changeRow(qc, everywhere, "a", { position: "a5" });
    const second = changeRow(qc, everywhere, "a", { position: "a8" });
    first.confirm({ position: "a6" });
    expect(rowNamed("a")?.position).toBe("a8");
    second.undo();
    expect(rowNamed("a")?.position).toBe("a6");
  });

  it("goes back to a teammate's value loaded between two that are refused", () => {
    const first = changeRow(qc, everywhere, "a", { name: "Doing" });
    qc.setQueryData(GROUPS, { taskGroups: [{ ...groups[0], name: "From a teammate" }] });
    const second = changeRow(qc, everywhere, "a", { name: "Later" });
    first.undo();
    second.undo();
    expect(rowNamed("a")?.name).toBe("From a teammate");
  });

  it("keeps a newer value a reload brought in", () => {
    const change = changeRow(qc, everywhere, "a", { name: "Doing" });
    qc.setQueryData(GROUPS, { taskGroups: [{ ...groups[0], name: "From a teammate" }] });
    change.undo();
    expect(rowNamed("a")?.name).toBe("From a teammate");
  });

  it("removes a field the row didn't have", () => {
    qc.setQueryData<unknown>(GROUPS, { taskGroups: [{ id: "a" }] });
    changeRow(qc, everywhere, "a", { name: "Doing" }).undo();
    expect(Object.keys(rowNamed("a") ?? {})).toEqual(["id"]);
  });

  it("confirms only the fields it still owns, and when the row last changed", () => {
    const change = changeRow(qc, everywhere, "a", { name: "Doing", position: "a5" });
    changeRow(qc, everywhere, "a", { name: "Later" });
    const updatedAt = "2026-02-02T00:00:00.000Z";
    change.confirm({ name: "Doing", position: "a7", color: "#123456", updatedAt });
    expect(rowNamed("a")).toMatchObject({ name: "Later", position: "a7", color: null, updatedAt });
  });

  it("leaves a query that was never loaded unloaded, and other rows as they are", () => {
    qc.removeQueries({ queryKey: GROUPS });
    changeRow(qc, everywhere, "a", { name: "Doing" });
    expect(listed()).toBeUndefined();
    expect(qc.getQueryData<{ taskGroups: unknown[] }>(FILTER_A)?.taskGroups[1]).toBe(groups[1]);
  });
});

describe("addRow", () => {
  const added = taskGroupFixture({ id: "e", name: "E" });

  it("adds the row last, once", () => {
    addRow(qc, listOnly, added);
    addRow(qc, listOnly, added);
    expect(ids()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("undoes only the new row", () => {
    const adding = addRow(qc, listOnly, added);
    changeRow(qc, listOnly, "a", { name: "Doing" });
    adding.undo();
    expect(listed()?.map(({ name }) => name)).toEqual(["Doing", "B", "C", "D"]);
  });

  it("takes the server's row but keeps an edit made since", () => {
    const adding = addRow(qc, listOnly, added);
    changeRow(qc, listOnly, "e", { name: "Later" });
    adding.confirm({ ...added, position: "a9" });
    expect(rowNamed("e")).toMatchObject({ name: "Later", position: "a9" });
  });

  it("puts a refused edit back to what the server saved for the new row", () => {
    const adding = addRow(qc, listOnly, added);
    const move = changeRow(qc, listOnly, "e", { position: "a1" });
    adding.confirm({ ...added, position: "a9" });
    move.undo();
    expect(rowNamed("e")?.position).toBe("a9");
  });

  it("leaves a list that was never loaded unloaded", () => {
    qc.removeQueries({ queryKey: GROUPS });
    addRow(qc, listOnly, added);
    expect(listed()).toBeUndefined();
  });
});

describe("removeRow", () => {
  it.each([
    ["in the order they were removed", [0, 1]],
    ["in the opposite order", [1, 0]],
  ])("puts neighbours back in their places when undone %s", (_, order) => {
    const removals = [removeRow(qc, everywhere, "b"), removeRow(qc, everywhere, "c")];
    expect(ids()).toEqual(["a", "d"]);
    for (const index of order) removals[index].undo();
    expect(ids()).toEqual(["a", "b", "c", "d"]);
  });

  it("goes back before a row added since, and only where it was", () => {
    const removal = removeRow(qc, everywhere, "d");
    addRow(qc, listOnly, taskGroupFixture({ id: "e" }));
    removal.undo();
    expect(ids()).toEqual(["a", "b", "c", "d", "e"]);
    const filtered = qc.getQueryData<{ taskGroups: { id: string }[] }>(FILTER_B)?.taskGroups;
    expect(filtered?.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("doesn't add a second copy of a row a reload brought back", () => {
    const removal = removeRow(qc, everywhere, "a");
    qc.setQueryData(GROUPS, { taskGroups: groups });
    removal.undo();
    expect(ids()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("the age of an edited copy", () => {
  const STALE_TIME = 30_000;
  const LIST = projectTasksQuery("proj-1").queryKey;
  const MINE = queryKeys.workspaces.dashboardMyTasks("ws-2", "all", [], [], {});
  const task = taskFixture({ id: "t-1", title: "Report" });
  const renameFromMyTasks = () =>
    editTask.perform(qc, [{ task, workspaceId: "ws-2", fields: { title: "Renamed" } }]);

  function openProject() {
    const fetchTasks = vi.fn(() => new Promise<{ tasks: (typeof task)[] }>(() => {}));
    const project = new QueryObserver(qc, {
      queryKey: LIST,
      queryFn: fetchTasks,
      staleTime: STALE_TIME,
    });
    project.subscribe(() => {})();
    return fetchTasks;
  }

  beforeEach(() => {
    outbox.answers = [];
    qc.setQueryData(MINE, { pages: [{ tasks: [task], nextCursor: null }], pageParams: [null] });
  });

  it.each([
    ["marked for reload", async () => qc.invalidateQueries({ queryKey: LIST })],
    [
      "loaded long ago",
      () => {
        qc.setQueryData(LIST, { tasks: [task] }, { updatedAt: Date.now() - 2 * STALE_TIME });
        return Promise.resolve();
      },
    ],
  ])("a project list %s is fetched on opening, after an edit made elsewhere", async (_, age) => {
    qc.setQueryData(LIST, { tasks: [task] });
    await age();
    const renaming = renameFromMyTasks();
    outbox.answers[0].resolve({ status: "sent", data: { task: { ...task, title: "Renamed" } } });
    await renaming;

    expect(qc.getQueryData(LIST)?.tasks[0].title).toBe("Renamed");
    expect(openProject()).toHaveBeenCalled();
  });

  it("a list just loaded isn't fetched again for an edit", () => {
    qc.setQueryData(LIST, { tasks: [task] });
    void renameFromMyTasks();
    expect(openProject()).not.toHaveBeenCalled();
  });

  it("changing, undoing and confirming rows all leave it, and its reload mark", async () => {
    const loadedAt = 1_000;
    qc.setQueryData(GROUPS, { taskGroups: groups }, { updatedAt: loadedAt });
    await qc.invalidateQueries({ queryKey: GROUPS });
    const age = () => {
      const state = qc.getQueryState(GROUPS);
      return [state?.dataUpdatedAt, state?.isInvalidated];
    };
    const steps = [
      () => changeRow(qc, everywhere, "a", { name: "Doing" }).undo(),
      () => changeRow(qc, everywhere, "a", { name: "Doing" }).confirm({ name: "Done" }),
      () => addRow(qc, listOnly, taskGroupFixture({ id: "e" })).undo(),
      () => removeRow(qc, everywhere, "b").undo(),
    ];
    for (const step of steps) {
      step();
      expect(age()).toEqual([loadedAt, true]);
    }
  });

  it("nothing is written to a query none of whose rows changed", () => {
    const other = taskFixture({ id: "t-2" });
    const WORKSPACE = queryKeys.workspaces.dashboard("ws-2");
    qc.setQueryData(LIST, { tasks: [other] });
    qc.setQueryData(MINE, { pages: [{ tasks: [other], nextCursor: null }], pageParams: [null] });
    qc.setQueryData(WORKSPACE, { overdueTasks: [other] });
    const updates = () =>
      [LIST, MINE, WORKSPACE].map((key) => qc.getQueryState(key)?.dataUpdateCount);
    const before = updates();
    void renameFromMyTasks();
    expect(updates()).toEqual(before);
  });
});
