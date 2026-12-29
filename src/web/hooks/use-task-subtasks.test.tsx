import type { DragEndEvent } from "@dnd-kit/core";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useTaskDrafts } from "@/web/components/task/detail/task-drafts";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import { ApiError } from "@/web/lib/api/client";
import { taskQuery } from "@/web/lib/queries";
import { subtaskFixture, taskDetailFixture } from "@/web/test-fixtures";

import { useTaskSubtasks } from "./use-task-subtasks";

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

const subtasks = [
  subtaskFixture({ id: "s-1", title: "Draft", position: "a1" }),
  subtaskFixture({ id: "s-2", title: "Review", position: "a2" }),
  subtaskFixture({ id: "s-3", title: "Send", position: "a3" }),
];
const NO_SUBTASKS = taskDetailFixture();
const dropOn = (active: string, over: string) =>
  ({ active: { id: active }, over: { id: over } }) as DragEndEvent;

function renderSubtasks() {
  const qc = new QueryClient();
  const personId = crypto.randomUUID();
  qc.setQueryData(taskQuery("task-1").queryKey, { task: taskDetailFixture({ subtasks }) });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const { data } = useQuery({ ...taskQuery("task-1"), enabled: false });
      const drafts = useTaskDrafts(personId, "task-1");
      return useTaskSubtasks({ task: data?.task ?? NO_SUBTASKS, workspaceId: "ws-1", drafts });
    },
    { wrapper }
  );
  return result;
}

const titles = (result: ReturnType<typeof renderSubtasks>) =>
  result.current.sortedSubtasks.map(({ title }) => title);

const settled = (step: () => void) =>
  act(async () => {
    step();
    await Promise.resolve();
  });

beforeEach(() => {
  outbox.answers = [];
  outbox.sent = [];
});

describe("adding a subtask", () => {
  it("trims the title, clears the field and shows the subtask under the id it sends", async () => {
    const result = renderSubtasks();
    act(() => result.current.setNewSubtaskTitle("  File it  "));
    await settled(() => void result.current.handleAddSubtask());

    expect(result.current.newSubtaskTitle).toBe("");
    const added = result.current.sortedSubtasks.at(-1);
    expect(added?.title).toBe("File it");
    expect(outbox.sent).toMatchObject([
      { path: "/api/tasks/task-1/subtasks", body: { id: added?.id, title: "File it" } },
    ]);
  });

  it("gives the title back, before what was typed since, when refused", async () => {
    const result = renderSubtasks();
    act(() => result.current.setNewSubtaskTitle("File it"));
    await settled(() => void result.current.handleAddSubtask());
    act(() => result.current.setNewSubtaskTitle("Then rest"));
    await settled(() => outbox.answers[0].reject(new ApiError(403, "No")));
    expect(result.current.newSubtaskTitle).toBe("File it Then rest");
    expect(titles(result)).toEqual(["Draft", "Review", "Send"]);
  });

  it("sends nothing for a blank title", async () => {
    const result = renderSubtasks();
    act(() => result.current.setNewSubtaskTitle("   "));
    await settled(() => void result.current.handleAddSubtask());
    expect(outbox.sent).toEqual([]);
  });
});

it("ticks, renames and deletes the subtask it is given", async () => {
  const result = renderSubtasks();
  await settled(() => {
    void result.current.handleSubtaskToggle(result.current.sortedSubtasks[0]);
    void result.current.handleRenameSubtask("s-2", "Check");
    void result.current.handleDeleteSubtask("s-3");
  });
  await vi.waitFor(() => expect(titles(result)).toEqual(["Draft", "Check"]));
  expect(result.current.sortedSubtasks[0].completed).toBe(true);
  expect(outbox.sent).toMatchObject([
    { method: "PATCH", path: "/api/subtasks/s-1", body: { completed: true } },
    { method: "PATCH", path: "/api/subtasks/s-2", body: { title: "Check" } },
    { method: "DELETE", path: "/api/subtasks/s-3" },
  ]);
});

describe("dragging a subtask", () => {
  it.each([
    ["to the top", "s-3", "s-1", ["Send", "Draft", "Review"]],
    ["to the bottom", "s-1", "s-3", ["Review", "Send", "Draft"]],
    ["between two others", "s-1", "s-2", ["Review", "Draft", "Send"]],
  ])("%s shows the new order in the render that ends the drag", (_, active, over, order) => {
    const result = renderSubtasks();
    act(() => void result.current.handleSubtaskDragEnd(dropOn(active, over)));
    expect(titles(result)).toEqual(order);
  });

  it("goes back, and says why, when the move is refused", async () => {
    const result = renderSubtasks();
    act(() => void result.current.handleSubtaskDragEnd(dropOn("s-3", "s-1")));
    await settled(() => outbox.answers[0].reject(new ApiError(403, "You can't edit this task")));
    await vi.waitFor(() => expect(titles(result)).toEqual(["Draft", "Review", "Send"]));
    expect(document.body.textContent).toContain("You can't edit this task");
  });

  it("sends nothing when dropped where it was", () => {
    const result = renderSubtasks();
    act(() => void result.current.handleSubtaskDragEnd(dropOn("s-1", "s-1")));
    expect(outbox.sent).toEqual([]);
  });
});
