import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { useProjectDashboard } from "@/web/hooks/use-project-dashboard";

import { MyTasksPreview, TimeGroupedTaskList } from "./components/TaskLists";
import Dashboard from "./Dashboard";

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme" },
    projects: [],
    projectsStatus: "ready",
    members: [],
  }),
}));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada" } } }),
}));

function ProjectDashboardLoad() {
  useProjectDashboard("proj-1");
  return null;
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["the dashboard", "/api/workspaces/ws-1/dashboard", <Dashboard />],
  [
    "upcoming tasks",
    "/api/workspaces/ws-1/dashboard/upcoming?limit=50",
    <TimeGroupedTaskList onTaskClick={vi.fn()} />,
  ],
  ["my tasks", "/api/workspaces/ws-1/dashboard/my-tasks", <MyTasksPreview onTaskClick={vi.fn()} />],
  ["the project dashboard", "/api/projects/proj-1/dashboard", <ProjectDashboardLoad />],
])("stops downloading %s when nobody is waiting for it", async (_, path, screen) => {
  const loads = new Map<string, AbortSignal | null | undefined>();
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      loads.set(url, init?.signal);
      return new Promise(() => {});
    })
  );
  const { unmount } = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{screen}</MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(() => expect([...loads.keys()]).toContain(path));

  unmount();
  expect(loads.get(path)?.aborted).toBe(true);
});
