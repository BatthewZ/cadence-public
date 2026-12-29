import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/web/lib/api/client";
import { projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { commentFixture, taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { createComment, deleteComment, editComment, type InfiniteCommentsData } from "./comments";
import type { TaskInput } from "./tasks";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map(() => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))),
}));

const LIST = projectTasksQuery("proj-1").queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const COMMENTS = queryKeys.tasks.comments("t-1");
const first = commentFixture({ id: "c-1", taskId: "t-1", body: "First" });
const second = commentFixture({ id: "c-2", taskId: "t-1", body: "Second" });
const third = commentFixture({ id: "c-3", taskId: "t-1", body: "Third" });
const author = { id: "user-1", name: "Ada" };
const input: TaskInput = { task: taskFixture({ id: "t-1", title: "Report" }), workspaceId: "ws-1" };

let qc: QueryClient;

const pages = () => qc.getQueryData<InfiniteCommentsData>(COMMENTS)?.pages;
const bodies = () => pages()?.map((page) => page.comments.map((comment) => comment.body));
const counts = () => ({
  panel: qc.getQueryData(DETAIL)?.task.commentCount,
  card: qc.getQueryData(LIST)?.tasks[0].commentCount,
});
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
const add = (id: string, body = "New") =>
  createComment.perform(qc, [{ ...input, id, body, author }]);
const edit = (commentId: string, body: string) =>
  editComment.perform(qc, [{ ...input, commentId, body }]);
const remove = (commentId: string) => deleteComment.perform(qc, [{ ...input, commentId }]);

beforeEach(() => {
  outbox.answers = [];
  qc = new QueryClient();
  qc.setQueryData(DETAIL, { task: taskDetailFixture({ id: "t-1", commentCount: 3 }) });
  qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1", commentCount: 3 })] });
  qc.setQueryData<InfiniteCommentsData>(COMMENTS, {
    pages: [
      { comments: [first, second], nextCursor: "c-2" },
      { comments: [third], nextCursor: null },
    ],
    pageParams: [undefined, "c-2"],
  });
});

describe("the comment count in the panel and on the card", () => {
  it("counts each comment made before any is answered", () => {
    void add("c-4");
    void add("c-5");
    void add("c-6");
    void remove("c-1");
    expect(counts()).toEqual({ panel: 5, card: 5 });
  });

  it("goes back by exactly one for each refusal", async () => {
    const adding = add("c-4");
    const removing = remove("c-1");
    await refuse(adding);
    expect(counts()).toEqual({ panel: 2, card: 2 });
    await refuse(removing);
    expect(counts()).toEqual({ panel: 3, card: 3 });
  });

  it("changes each copy from its own number", () => {
    qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1", commentCount: 1 })] });
    void add("c-4");
    expect(counts()).toEqual({ panel: 4, card: 2 });
  });
});

describe("adding a comment", () => {
  it("shows it once, last, by its author", () => {
    void add("c-4");
    expect(bodies()).toEqual([
      ["First", "Second"],
      ["Third", "New"],
    ]);
    expect(pages()?.[1].comments[1]).toMatchObject({ id: "c-4", authorId: "user-1" });
  });

  it("starts the list when none is loaded, still due a load", () => {
    qc.removeQueries({ queryKey: COMMENTS });
    void add("c-4");
    expect(bodies()).toEqual([["New"]]);
    expect(qc.getQueryState(COMMENTS)?.dataUpdatedAt).toBe(0);
  });

  it("takes the server's copy but keeps an edit made meanwhile", async () => {
    const adding = add("c-4");
    void edit("c-4", "Newer");
    const createdAt = "2026-02-02T00:00:00.000Z";
    await accept(adding, { comment: commentFixture({ id: "c-4", body: "New", createdAt }) });
    expect(pages()?.[1].comments[1]).toMatchObject({ body: "Newer", createdAt });
  });

  it("removes only itself when refused", async () => {
    const adding = add("c-4");
    void add("c-5", "Another");
    await refuse(adding);
    expect(bodies()).toEqual([
      ["First", "Second"],
      ["Third", "Another"],
    ]);
  });
});

it("a refused edit restores the body", async () => {
  const changing = edit("c-2", "Changed");
  expect(bodies()?.[0]).toEqual(["First", "Changed"]);
  await refuse(changing);
  expect(pages()?.[0].comments[1]).toEqual(second);
});

it("a refused delete puts the comment back on its page and in its place", async () => {
  const removing = remove("c-1");
  expect(bodies()).toEqual([["Second"], ["Third"]]);
  await refuse(removing);
  expect(bodies()).toEqual([["First", "Second"], ["Third"]]);
});
