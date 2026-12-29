import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "@/shared/types/api";
import { ApiError } from "@/web/lib/api/client";
import { projectLabelsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { labelFixture, taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import {
  assignLabel,
  createLabel,
  deleteLabel,
  editLabel,
  type LabelEdit,
  unassignLabel,
} from "./labels";
import type { TaskInput } from "./tasks";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
  sent: [] as { label: string }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: typeof outbox.sent) => {
    outbox.sent.push(...requests);
    return requests.map(
      () => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))
    );
  },
}));

const P = "proj-1";
const workspaceId = "ws-1";
const LABELS = projectLabelsQuery(P).queryKey;
const LIST = projectTasksQuery(P).queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const COMMENTS = queryKeys.tasks.comments("t-1");
const bug = labelFixture({ id: "l-bug", name: "Bug", color: "#ef4444", taskCount: 2 });
const docs = labelFixture({ id: "l-docs", name: "Docs", color: "#3b82f6", taskCount: 0 });
const info = ({ id, name, color }: typeof bug) => ({ id, name, color });
const task = taskFixture({ id: "t-1", title: "Report", labels: [info(bug)] });
const input: TaskInput = { task, workspaceId };

let qc: QueryClient;

const labels = () => qc.getQueryData(LABELS)?.labels;
const usage = () => labels()?.map((label) => [label.name, label.taskCount]);
const names = (row: Pick<Task, "labels"> | undefined) => row?.labels?.map((label) => label.name);
const embedded = () => ({
  card: names(qc.getQueryData(LIST)?.tasks[0]),
  otherCard: names(qc.getQueryData(LIST)?.tasks[1]),
  panel: names(qc.getQueryData(DETAIL)?.task),
});
const cacheNow = () => [LABELS, LIST, DETAIL, COMMENTS].map((key) => qc.getQueryData<unknown>(key));
const nextAnswer = () => {
  const answer = outbox.answers.shift();
  if (!answer) throw new Error("Nothing was sent");
  return answer;
};
const accept = async (performing: Promise<unknown>, reply: unknown) => {
  nextAnswer().resolve({ status: "sent", data: reply });
  await performing;
};
const refuse = async (performing: Promise<unknown>) => {
  nextAnswer().reject(new ApiError(409, "Taken"));
  await performing;
};
const edit = (fields: LabelEdit) => editLabel.perform(qc, [{ label: bug, workspaceId, fields }]);
const remove = () => deleteLabel.perform(qc, [{ label: bug, workspaceId }]);
const create = () =>
  createLabel.perform(qc, [
    { projectId: P, workspaceId, id: "l-new", name: "Chore", color: "#22c55e" },
  ]);
const assign = (label = docs) => assignLabel.perform(qc, [{ ...input, label }]);
const unassign = (label = bug) => unassignLabel.perform(qc, [{ ...input, label }]);

beforeEach(() => {
  outbox.answers = [];
  outbox.sent = [];
  qc = new QueryClient();
  qc.setQueryData(LABELS, { labels: [bug, docs] });
  qc.setQueryData(LIST, { tasks: [task, taskFixture({ id: "t-2", labels: [info(bug)] })] });
  qc.setQueryData(DETAIL, { task: taskDetailFixture({ ...task, labels: [info(bug)] }) });
  qc.setQueryData(COMMENTS, { pages: [{ comments: [], nextCursor: null }], pageParams: [null] });
});

describe("renaming and recolouring a label", () => {
  it("shows in the list and on every task that carries it, and back when refused", async () => {
    const before = cacheNow();
    const renaming = edit({ name: "Defect" });
    expect(labels()?.[0].name).toBe("Defect");
    expect(embedded()).toEqual({ card: ["Defect"], otherCard: ["Defect"], panel: ["Defect"] });
    await refuse(renaming);
    expect(cacheNow()).toEqual(before);
  });

  it("a refusal undoes the name even on a task given the label meanwhile", async () => {
    const renaming = edit({ name: "Docs" });
    expect(labels()?.[0].name).toBe("Docs");
    void unassign();
    void assign(bug);
    await refuse(renaming);
    expect(labels()?.[0].name).toBe("Bug");
  });
});

describe("deleting a label", () => {
  it("takes it off every task, and a refusal puts it back everywhere", async () => {
    const before = cacheNow();
    const removing = remove();
    expect(usage()).toEqual([["Docs", 0]]);
    expect(embedded()).toEqual({ card: [], otherCard: [], panel: [] });
    await refuse(removing);
    expect(cacheNow()).toEqual(before);
  });
});

describe("creating a label", () => {
  it("lists it at once, unused, and keeps that count when the server answers", async () => {
    const creating = create();
    expect(usage()?.at(-1)).toEqual(["Chore", 0]);
    const createdAt = "2026-02-02T00:00:00.000Z";
    await accept(creating, {
      label: { id: "l-new", projectId: P, name: "Chore", color: "#22c55e", createdAt },
    });
    expect(labels()?.at(-1)).toMatchObject({ createdAt, taskCount: 0 });
  });

  it("disappears when refused", async () => {
    const creating = create();
    expect(usage()).toHaveLength(3);
    await refuse(creating);
    expect(labels()).toEqual([bug, docs]);
  });
});

describe("putting a label on a task and taking it off", () => {
  it("shows on the card and in the panel, and counts one more task", () => {
    void assign();
    expect(embedded()).toEqual({
      card: ["Bug", "Docs"],
      otherCard: ["Bug"],
      panel: ["Bug", "Docs"],
    });
    expect(usage()).toEqual([
      ["Bug", 2],
      ["Docs", 1],
    ]);
  });

  it.each([
    ["assigning", () => assign()],
    ["removing", () => unassign()],
  ])("a refusal of %s changes everything back", async (_, perform) => {
    const before = cacheNow();
    const performing = perform();
    expect(cacheNow()).not.toEqual(before);
    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it.each([
    ["off and on again", () => [unassign(), assign(bug)]],
    ["on and off again", () => [assign(), unassign(docs)]],
  ])("putting it %s, both refused, changes everything back", async (_, perform) => {
    const before = cacheNow();
    for (const performing of perform()) await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("a refused removal puts the label back in its place", async () => {
    const both = { ...task, labels: [info(bug), info(docs)] };
    qc.setQueryData(LIST, { tasks: [both] });
    qc.setQueryData(DETAIL, { task: taskDetailFixture(both) });
    await refuse(unassign());
    expect(embedded()).toMatchObject({ card: ["Bug", "Docs"], panel: ["Bug", "Docs"] });
  });

  it("a refusal keeps the label when it was put on again since", async () => {
    const first = assign();
    void unassign(docs);
    void assign();
    await refuse(first);
    expect(embedded().panel).toEqual(["Bug", "Docs"]);
    expect(usage()?.[1]).toEqual(["Docs", 1]);
  });

  it("counts nothing for a label the task already carries", () => {
    void assign(bug);
    expect(embedded().panel).toEqual(["Bug"]);
    expect(usage()?.[0]).toEqual(["Bug", 2]);
  });
});

it("names each queued change after its label and task", () => {
  void create();
  void edit({ name: "Defect" });
  void edit({ color: "#000000" });
  void assign();
  void unassign();
  void remove();
  expect(outbox.sent.map(({ label }) => label)).toEqual([
    "Add label “Chore”",
    "Rename label to “Defect”",
    "Recolor label “Bug”",
    "Add label “Docs” to “Report”",
    "Remove label “Bug” from “Report”",
    "Delete label “Bug”",
  ]);
});
