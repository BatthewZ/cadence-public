import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/web/lib/api/client";
import { projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { subtaskFixture, taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { createSubtask, deleteSubtask, editSubtask, type SubtaskEdit } from "./subtasks";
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

const LIST = projectTasksQuery("proj-1").queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const draft = subtaskFixture({ id: "s-1", taskId: "t-1", title: "Draft", position: "a1" });
const review = subtaskFixture({
  id: "s-2",
  taskId: "t-1",
  title: "Review",
  position: "a2",
  completed: true,
});
const task = taskDetailFixture({ id: "t-1", title: "Report", subtasks: [draft, review] });
const input: TaskInput = { task, workspaceId: "ws-1" };

let qc: QueryClient;

const subtasks = () => qc.getQueryData(DETAIL)?.task.subtasks;
const progress = () => {
  const card = qc.getQueryData(LIST)?.tasks[0];
  return `${card?.subtaskCompletedCount}/${card?.subtaskCount}`;
};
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
  nextAnswer().reject(new ApiError(403, "No"));
  await performing;
};
const add = (id: string, title = "New") => createSubtask.perform(qc, [{ ...input, id, title }]);
const edit = (subtask: typeof draft, fields: SubtaskEdit) =>
  editSubtask.perform(qc, [{ ...input, subtask, fields }]);
const remove = (subtask: typeof draft) => deleteSubtask.perform(qc, [{ ...input, subtask }]);

beforeEach(() => {
  outbox.answers = [];
  outbox.sent = [];
  qc = new QueryClient();
  qc.setQueryData(DETAIL, { task });
  qc.setQueryData(LIST, {
    tasks: [
      taskFixture({ id: "t-1", title: "Report", subtaskCount: 2, subtaskCompletedCount: 1 }),
      taskFixture({ id: "t-2", subtaskCount: 5, subtaskCompletedCount: 5 }),
    ],
  });
});

describe("subtask progress on the card", () => {
  it("follows adding, ticking and deleting before any is answered", () => {
    void add("s-3");
    expect(progress()).toBe("1/3");
    void edit(draft, { completed: true });
    expect(progress()).toBe("2/3");
    void remove(review);
    expect(progress()).toBe("1/2");
    expect(qc.getQueryData(LIST)?.tasks[1]).toMatchObject({
      subtaskCount: 5,
      subtaskCompletedCount: 5,
    });
  });

  it("goes back by one refused write, whatever was made after it", async () => {
    const adding = add("s-3");
    void edit(draft, { completed: true });
    await refuse(adding);
    expect(progress()).toBe("2/2");
  });

  it("appears on a card that came without counts", () => {
    qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1" })] });
    void add("s-3");
    expect(progress()).toBe("1/3");
  });
});

describe("a refused subtask write", () => {
  it("removes the subtask it added", async () => {
    const adding = add("s-3");
    expect(subtasks()).toHaveLength(3);
    await refuse(adding);
    expect(subtasks()).toEqual([draft, review]);
    expect(progress()).toBe("1/2");
  });

  it("puts a deleted subtask back where it was", async () => {
    const removing = remove(draft);
    expect(subtasks()).toEqual([review]);
    await refuse(removing);
    expect(subtasks()).toEqual([draft, review]);
    expect(progress()).toBe("1/2");
  });

  it("unticks it again", async () => {
    const ticking = edit(draft, { completed: true });
    expect(progress()).toBe("2/2");
    await refuse(ticking);
    expect(subtasks()).toEqual([draft, review]);
    expect(progress()).toBe("1/2");
  });
});

it("a new subtask takes the position the server chose", async () => {
  await accept(add("s-3"), { subtask: subtaskFixture({ id: "s-3", position: "a9" }) });
  expect(subtasks()?.at(-1)).toMatchObject({ id: "s-3", position: "a9" });
});

it("adds after the last subtask by position, whatever their order in the cache", () => {
  qc.setQueryData(DETAIL, { task: { ...task, subtasks: [review, draft] } });
  void add("s-3");
  const added = subtasks()?.at(-1);
  expect(added && added.position > review.position).toBe(true);
});

it("names each queued change after its subtask", () => {
  void add("s-3");
  void edit(draft, { completed: true });
  void edit(review, { completed: false });
  void edit(draft, { title: "Outline" });
  void edit(draft, { position: "a3" });
  void remove(draft);
  expect(outbox.sent.map(({ label }) => label)).toEqual([
    "Add subtask “New”",
    "Complete subtask “Draft”",
    "Reopen subtask “Review”",
    "Rename subtask “Draft”",
    "Reorder subtask “Draft”",
    "Delete subtask “Draft”",
  ]);
});
