import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/web/lib/api/client";
import { projectTaskGroupsQuery, projectTasksQuery } from "@/web/lib/queries";
import { taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import { useTaskActions } from "./use-task-actions";

const sendWrites = vi.hoisted(() => vi.fn<(requests: unknown[]) => Promise<unknown>[]>());
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/web/lib/offline/send-write", () => ({ sendWrites }));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));

const TASKS = projectTasksQuery("proj-1").queryKey;
const task = taskFixture({
  id: "t-1",
  title: "Ship it",
  taskGroupId: "g-done",
  completed: true,
  completedAt: "2026-01-02T00:00:00.000Z",
  position: "a1",
});

let qc: QueryClient;
const shown = () => qc.getQueryData(TASKS)?.tasks;

function setup() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(() => useTaskActions({ task, workspaceId: "ws-1" }), { wrapper }).result;
}

beforeEach(() => {
  qc = new QueryClient();
  qc.setQueryData(TASKS, { tasks: [task] });
  qc.setQueryData(projectTaskGroupsQuery("proj-1").queryKey, {
    taskGroups: [
      taskGroupFixture({ id: "g-todo", position: "a0" }),
      taskGroupFixture({ id: "g-done", isCompletionGroup: true, position: "a1" }),
    ],
  });
});

afterEach(() => {
  qc.clear();
  vi.resetAllMocks();
});

describe("useTaskActions", () => {
  it("keeps a queued move on screen and says nothing", async () => {
    sendWrites.mockReturnValue([Promise.resolve({ status: "queued" })]);
    const actions = setup();
    await act(() => actions.current.handleMoveToGroup("g-todo"));

    expect(sendWrites).toHaveBeenCalledWith([
      {
        method: "PATCH",
        path: "/api/tasks/t-1/move",
        body: { taskGroupId: "g-todo", position: "a1" },
        label: "Move “Ship it”",
      },
    ]);
    expect(shown()).toMatchObject([{ taskGroupId: "g-todo", completed: false, completedAt: null }]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("sends nothing when the task is already in the chosen column", async () => {
    const actions = setup();
    await act(() => actions.current.handleMoveToGroup("g-done"));
    expect(sendWrites).not.toHaveBeenCalled();
  });

  it("undoes a refused move and says so once", async () => {
    sendWrites.mockReturnValue([Promise.reject(new ApiError(403, "Forbidden"))]);
    const actions = setup();
    await act(() => actions.current.handleMoveToGroup("g-todo"));

    expect(shown()).toEqual([task]);
    expect(toast.mock.calls).toEqual([["Failed to move task", { variant: "error" }]]);
  });

  it("removes a deleted task before the answer and puts it back when refused", async () => {
    let refuse: (error: unknown) => void = () => {};
    sendWrites.mockReturnValue([new Promise((_, reject) => (refuse = reject))]);
    const actions = setup();
    let deleting = Promise.resolve();
    act(() => void (deleting = actions.current.handleDeleteConfirm()));
    expect(shown()).toEqual([]);

    refuse(new ApiError(403, "Forbidden"));
    await act(() => deleting);
    expect(shown()).toEqual([task]);
    expect(toast.mock.calls).toEqual([["Failed to delete task", { variant: "error" }]]);
  });
});
