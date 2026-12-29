import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectMember } from "@/shared/types/api";
import type { ProjectRole } from "@/shared/types/roles";
import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { ApiError } from "@/web/lib/api/client";
import { projectMembersQuery, projectTaskGroupsQuery, projectTasksQuery } from "@/web/lib/queries";
import { projectMemberFixture, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import { BulkActionBar } from "./BulkActionBar";

const answer = vi.hoisted(() => vi.fn<(request: { path: string }) => Promise<unknown>>());
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: { path: string }[]) => requests.map((request) => answer(request)),
}));
vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: { get: () => new Promise(() => {}) },
}));
vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: () => ({
    project: { id: "proj-1", workspaceId: "ws-1" },
    tasks: TASKS,
    taskGroups: GROUPS,
    members: [],
  }),
}));
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", policy: DEFAULT_WORKSPACE_POLICY },
    role: "member",
    members: [],
  }),
}));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1" } } }),
}));
vi.mock("@/web/components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? (
      <button type="button" onClick={onConfirm}>
        Confirm delete
      </button>
    ) : null,
}));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));

const TASKS = [
  taskFixture({ id: "t-1", title: "One", taskGroupId: "g-todo", position: "a0" }),
  taskFixture({
    id: "t-2",
    title: "Two",
    taskGroupId: "g-todo",
    priority: "low",
    position: "a1",
  }),
];
const GROUPS = [
  taskGroupFixture({ id: "g-todo", name: "To do", position: "a0" }),
  taskGroupFixture({ id: "g-done", name: "Done", isCompletionGroup: true, position: "a1" }),
];

let qc: QueryClient;
const onClearSelection = vi.fn();
const shown = () => qc.getQueryData(projectTasksQuery("proj-1").queryKey)?.tasks;

function renderBar(members?: ProjectMember[]) {
  if (members) qc.setQueryData(projectMembersQuery("proj-1").queryKey, { members });
  return render(
    <QueryClientProvider client={qc}>
      <BulkActionBar selectedIds={new Set(["t-1", "t-2"])} onClearSelection={onClearSelection} />
    </QueryClientProvider>
  );
}

async function choose(menu: RegExp, item: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

beforeEach(() => {
  qc = new QueryClient();
  qc.setQueryData(projectTasksQuery("proj-1").queryKey, { tasks: TASKS });
  qc.setQueryData(projectTaskGroupsQuery("proj-1").queryKey, { taskGroups: GROUPS });
});

afterEach(() => {
  qc.clear();
  vi.resetAllMocks();
});

describe("BulkActionBar with queued writes", () => {
  beforeEach(() => {
    answer.mockResolvedValue({ status: "queued" });
  });

  it("reports queued priority changes as done and keeps them on screen", async () => {
    renderBar();
    await choose(/priority/i, "High");

    await waitFor(() =>
      expect(toast.mock.calls).toEqual([["Updated 2 tasks", { variant: "success" }]])
    );
    expect(answer).toHaveBeenCalledWith({
      method: "PATCH",
      path: "/api/tasks/t-2",
      body: { priority: "high" },
      label: "Set priority of “Two”",
    });
    expect(shown()?.map((t) => t.priority)).toEqual(["high", "high"]);
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });

  it("clears due dates with one write per task, whatever date was typed first", async () => {
    renderBar();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Due date" }));
    const field = screen.getByLabelText("Due date");
    await user.click(field);
    fireEvent.keyDown(field, { key: "1" });
    fireEvent.change(field, { target: { value: "2026-03-15" } });
    await user.click(screen.getByRole("button", { name: "Clear due date" }));

    await waitFor(() => expect(onClearSelection).toHaveBeenCalled());
    expect(answer.mock.calls).toMatchObject([
      [{ path: "/api/tasks/t-1", body: { dueDate: null } }],
      [{ path: "/api/tasks/t-2", body: { dueDate: null } }],
    ]);
  });

  it("keeps a queued move on screen, completed by the Done column", async () => {
    renderBar();
    await choose(/move/i, "Done");

    await waitFor(() =>
      expect(toast.mock.calls).toEqual([["Moved 2 tasks", { variant: "success" }]])
    );
    expect(shown()).toMatchObject([
      { taskGroupId: "g-done", completed: true },
      { taskGroupId: "g-done", completed: true },
    ]);
  });
});

describe("BulkActionBar delete", () => {
  it("removes every task at once and restores only the ones the server refused", async () => {
    let refuse: () => void = () => {};
    answer.mockImplementation(({ path }) =>
      path === "/api/tasks/t-1"
        ? Promise.resolve({ status: "queued" })
        : new Promise((_, reject) => (refuse = () => reject(new ApiError(403, "No"))))
    );
    const user = userEvent.setup();
    renderBar();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete" }));
    expect(shown()).toEqual([]);

    refuse();
    await waitFor(() =>
      expect(toast.mock.calls).toEqual([["Failed to delete 1 of 2 tasks", { variant: "error" }]])
    );
    expect(shown()?.map((t) => t.id)).toEqual(["t-2"]);
  });
});

describe("BulkActionBar permissions", () => {
  const signedInAs = (role: ProjectRole) => [projectMemberFixture({ userId: "user-1", role })];

  it("offers nothing to someone who can't edit tasks", () => {
    renderBar(signedInAs("viewer"));
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows for a project member", () => {
    renderBar(signedInAs("member"));
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeInTheDocument();
  });

  it("shows while permissions are still loading", () => {
    renderBar();
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeInTheDocument();
  });
});
