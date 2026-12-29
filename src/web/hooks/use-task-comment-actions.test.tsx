import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTaskDrafts } from "@/web/components/task/detail/task-drafts";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import { ApiError } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";
import type { InfiniteCommentsData } from "@/web/lib/writes/comments";
import { commentFixture, taskDetailFixture } from "@/web/test-fixtures";

import { useTaskCommentActions } from "./use-task-comment-actions";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
  sent: [] as { method: string; path: string; body: unknown }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: typeof outbox.sent) => {
    outbox.sent.push(...requests);
    return requests.map(
      () => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))
    );
  },
}));

const COMMENTS = queryKeys.tasks.comments("task-1");
const task = taskDetailFixture({ title: "Report", commentCount: 1 });

function renderActions() {
  const qc = new QueryClient();
  qc.setQueryData<InfiniteCommentsData>(COMMENTS, {
    pages: [{ comments: [commentFixture({ id: "c-1", body: "First" })], nextCursor: null }],
    pageParams: [undefined],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
  const currentUser = { id: crypto.randomUUID(), name: "Ada" };
  const { result } = renderHook(
    () => {
      const drafts = useTaskDrafts(currentUser.id, task.id);
      return useTaskCommentActions({ task, workspaceId: "ws-1", currentUser, drafts });
    },
    { wrapper }
  );
  const comments = () =>
    qc.getQueryData<InfiniteCommentsData>(COMMENTS)?.pages.flatMap((page) => page.comments) ?? [];
  return { result, comments, currentUser };
}

async function addComment(result: ReturnType<typeof renderActions>["result"], body: string) {
  act(() => result.current.setDraft(body));
  await settled(() => void result.current.add());
}

const settled = (step: () => void) =>
  act(async () => {
    step();
    await Promise.resolve();
  });

beforeEach(() => {
  outbox.answers = [];
  outbox.sent = [];
});

describe("adding a comment", () => {
  it("clears the box and shows the comment, by you, under the id it sends", async () => {
    const { result, comments, currentUser } = renderActions();
    await addComment(result, "  Looks good  ");

    expect(result.current.draft).toBe("");
    const added = comments().at(-1);
    expect(added).toMatchObject({
      body: "Looks good",
      authorId: currentUser.id,
      authorName: "Ada",
    });
    expect(outbox.sent).toMatchObject([
      { path: "/api/tasks/task-1/comments", body: { id: added?.id, body: "Looks good" } },
    ]);
  });

  it("is busy until it is answered or queued", async () => {
    const { result } = renderActions();
    await addComment(result, "On the train");
    expect(result.current.isAdding).toBe(true);
    await settled(() => outbox.answers[0].resolve({ status: "queued" }));
    expect(result.current.isAdding).toBe(false);
    expect(result.current.draft).toBe("");
  });

  it("gives the text back, and says why, when refused", async () => {
    const { result, comments } = renderActions();
    await addComment(result, "Rejected");
    await settled(() => outbox.answers[0].reject(new ApiError(403, "Comments are closed")));
    expect(result.current.draft).toBe("Rejected");
    expect(comments().map(({ body }) => body)).toEqual(["First"]);
    expect(document.body.textContent).toContain("Comments are closed");
  });

  it("keeps both texts when another was started, the refused one first", async () => {
    const { result } = renderActions();
    await addComment(result, "Rejected");
    act(() => result.current.setDraft("Another thought"));
    await settled(() => outbox.answers[0].reject(new Error("No")));
    expect(result.current.draft).toBe("Rejected\n\nAnother thought");
  });

  it("adds no blank lines when only spaces were typed since", async () => {
    const { result } = renderActions();
    await addComment(result, "Rejected");
    act(() => result.current.setDraft("  \n"));
    await settled(() => outbox.answers[0].reject(new Error("No")));
    expect(result.current.draft).toBe("Rejected");
  });
});

describe("editing a comment", () => {
  function startEditing(text: string) {
    const rendered = renderActions();
    act(() => rendered.result.current.startEdit({ id: "c-1", body: "First" }));
    act(() => rendered.result.current.changeEdit("c-1", text));
    return rendered;
  }

  it("shows the new text and closes the editor at once", async () => {
    const { result, comments } = startEditing(" Changed ");
    await settled(() => void result.current.saveEdit("c-1"));
    expect(result.current.edits).toEqual({});
    expect(comments()[0].body).toBe("Changed");
    expect(outbox.sent).toMatchObject([
      { method: "PATCH", path: "/api/comments/c-1", body: { body: "Changed" } },
    ]);
  });

  it("opens the editor again with the text when refused", async () => {
    const { result, comments } = startEditing("Changed");
    await settled(() => void result.current.saveEdit("c-1"));
    await settled(() => outbox.answers[0].reject(new ApiError(403, "Too late")));
    expect(result.current.edits["c-1"].text).toBe("Changed");
    expect(comments()[0].body).toBe("First");
  });

  it("leaves a newer edit of the same comment alone when the older one is refused", async () => {
    const { result } = startEditing("Changed");
    await settled(() => void result.current.saveEdit("c-1"));
    act(() => result.current.startEdit({ id: "c-1", body: "Changed" }));
    act(() => result.current.changeEdit("c-1", "Changed again"));
    await settled(() => outbox.answers[0].reject(new ApiError(403, "Too late")));
    expect(result.current.edits["c-1"].text).toBe("Changed again");
  });

  it("sends nothing for text left as it was, or emptied", async () => {
    const { result } = startEditing("First");
    await settled(() => void result.current.saveEdit("c-1"));
    expect(result.current.edits).toEqual({});
    act(() => result.current.changeEdit("c-1", "  "));
    await settled(() => void result.current.saveEdit("c-1"));
    expect(result.current.edits["c-1"].text).toBe("  ");
    expect(outbox.sent).toEqual([]);
  });

  it("can restore a changed text after cancelling, and has nothing to restore otherwise", () => {
    const { result } = startEditing("Changed");
    act(() => result.current.cancelEdit("c-1"));
    expect(result.current).toMatchObject({ edits: {}, discardedEditId: "c-1" });
    act(() => result.current.restoreEdit());
    expect(result.current.edits["c-1"].text).toBe("Changed");

    act(() => result.current.changeEdit("c-1", "First"));
    act(() => result.current.cancelEdit("c-1"));
    expect(result.current.discardedEditId).toBeNull();
  });
});

it("deletes a comment", async () => {
  const { result, comments } = renderActions();
  await settled(() => void result.current.remove("c-1"));
  expect(comments()).toEqual([]);
  expect(outbox.sent).toMatchObject([{ method: "DELETE", path: "/api/comments/c-1" }]);
});
