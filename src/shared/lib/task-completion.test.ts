import { describe, expect, it } from "vitest";

import { completionAfterMove, completionTarget } from "./task-completion";

const group = (id: string, position: string, isCompletionGroup = false) => ({
  id,
  position,
  isCompletionGroup,
});

const todo = group("todo", "a0");
const doing = group("doing", "a1");
const done = group("done", "a2", true);
const archive = group("archive", "a3", true);
const outOfOrder = [archive, doing, done, todo];

describe("completionTarget when completing", () => {
  it("sends the task to the first Done group by position", () => {
    expect(completionTarget(outOfOrder, "todo", true)).toBe("done");
  });

  it("moves a task from a later Done group to the first one", () => {
    expect(completionTarget(outOfOrder, "archive", true)).toBe("done");
  });

  it("leaves a task already in the first Done group", () => {
    expect(completionTarget(outOfOrder, "done", true)).toBeNull();
  });

  it("leaves the task where it is when the project has no Done group", () => {
    expect(completionTarget([doing, todo], "todo", true)).toBeNull();
  });

  it("breaks a position tie by id", () => {
    const tied = [todo, group("done-b", "a5", true), group("done-a", "a5", true)];
    expect(completionTarget(tied, "todo", true)).toBe("done-a");
  });

  it("orders positions by character code, as SQLite does", () => {
    const mixedCase = [todo, group("lower", "a0a", true), group("upper", "a0Z", true)];
    expect(completionTarget(mixedCase, "todo", true)).toBe("upper");
  });
});

describe("completionTarget when reopening", () => {
  it.each(["done", "archive"])("sends a task in %s to the first group that isn't Done", (id) => {
    expect(completionTarget(outOfOrder, id, false)).toBe("todo");
  });

  it("leaves a task that isn't in a Done group", () => {
    expect(completionTarget(outOfOrder, "doing", false)).toBeNull();
  });

  it("leaves the task where it is when every group is a Done group", () => {
    expect(completionTarget([archive, done], "done", false)).toBeNull();
  });

  it("breaks a position tie by id", () => {
    const tied = [done, group("open-b", "a0"), group("open-a", "a0")];
    expect(completionTarget(tied, "done", false)).toBe("open-a");
  });

  it("leaves a task whose group is unknown", () => {
    expect(completionTarget(outOfOrder, "deleted", false)).toBeNull();
  });
});

it("does not reorder the caller's groups", () => {
  const groups = [...outOfOrder];
  completionTarget(groups, "todo", true);
  expect(groups).toEqual(outOfOrder);
});

describe("completionAfterMove", () => {
  it.each([
    ["into Done completes an open task", todo, done, false, true],
    ["into Done keeps a completed task completed", todo, done, true, true],
    ["out of Done reopens a completed task", done, todo, true, false],
    ["out of Done keeps an open task open", done, todo, false, false],
    ["between Done groups keeps a completed task completed", done, archive, true, true],
    ["between Done groups completes an open task", done, archive, false, true],
    ["between open groups keeps an open task open", todo, doing, false, false],
    ["between open groups reopens a completed task", todo, doing, true, false],
    ["within Done keeps an open task open", done, done, false, false],
    ["within an open group keeps a completed task completed", todo, todo, true, true],
  ] as const)("%s", (_, from, to, completed, expected) => {
    expect(completionAfterMove(from, to, completed)).toBe(expected);
  });
});
