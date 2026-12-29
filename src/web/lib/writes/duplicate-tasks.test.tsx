import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import { TaskDetailPanel } from "@/web/components/task/detail/TaskDetailPanel";
import { projectTasksQuery } from "@/web/lib/queries";
import { taskDetailFixture, taskFixture } from "@/web/test-fixtures";

const server = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: server,
}));
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ workspace: { id: "ws-1", slug: "solo" }, members: [] }),
}));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/web/components/ui/AppShell", () => ({ useAppShell: () => ({ isMobile: false }) }));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada" } } }),
}));
vi.mock("@/web/hooks/use-permissions", () => ({
  useProjectPermissions: () => ({ canEditTasks: true }),
}));
vi.mock("@/web/components/task/detail/TaskActivityFeed", () => ({ TaskActivityFeed: () => null }));
vi.mock("@/web/components/task/detail/TaskAttachmentSection", () => ({
  TaskAttachmentSection: () => null,
}));
vi.mock("@/web/components/task/detail/TaskDetailProperties", () => ({
  TaskDetailProperties: () => null,
}));

const original = taskFixture({
  title: "Water",
  assigneeId: "user-1",
  assigneeName: "Ada",
  assigneeAvatarUrl: "/ada.png",
});
const copy = taskFixture({ id: "task-2", title: "Water (copy)", assigneeId: "user-1" });

function Board() {
  const { data } = useQuery(projectTasksQuery("proj-1"));
  return data?.tasks.map(({ id, title, assigneeName }) => (
    <p key={id}>{`${title}: ${assigneeName ?? "nobody"}`}</p>
  ));
}

it("a copy made from the panel shows its assignee with no one else in the workspace", async () => {
  const onServer = [original];
  server.get.mockImplementation((path: string) => {
    if (path === projectTasksQuery("proj-1").path) return Promise.resolve({ tasks: [...onServer] });
    if (path === "/api/tasks/task-1") {
      return Promise.resolve({ task: taskDetailFixture({ title: "Water", assigneeId: "user-1" }) });
    }
    return Promise.resolve({ comments: [], nextCursor: null });
  });
  server.post.mockImplementation(() => {
    onServer.push({ ...copy, assigneeName: "Ada", assigneeAvatarUrl: "/ada.png" });
    return Promise.resolve({ task: copy });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/?task=task-1"]}>
        <Board />
        <TaskDetailPanel />
      </MemoryRouter>
    </QueryClientProvider>
  );

  await userEvent.click(await screen.findByRole("button", { name: "Duplicate task" }));

  expect(await screen.findByText("Water (copy): Ada")).toBeInTheDocument();
});
