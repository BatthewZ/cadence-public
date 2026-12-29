import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";

import { queryKeys } from "@/web/lib/query-keys";

import Dashboard from "./Dashboard";

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme" },
    projects: [{ id: "proj-1", name: "Kites", status: "active" }],
    projectsStatus: "ready",
    members: [],
  }),
}));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada" } } }),
}));
vi.mock("@/web/lib/api/client", async () => ({
  ...(await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client")),
  api: { get: () => new Promise(() => {}) },
}));

globalThis.IntersectionObserver = class {
  observe() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver;

const lateTasks = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `task-${i}`,
    title: `Late ${i}`,
    completed: false,
    priority: "high",
    dueDate: "2026-01-02T00:00:00.000Z",
    projectId: "proj-1",
    projectName: "Kites",
    assigneeName: null,
    assigneeImage: null,
  }));

function renderDashboard(overdueTasks: ReturnType<typeof lateTasks>) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(queryKeys.workspaces.dashboard("ws-1"), {
    projects: [],
    taskCounts: { activeCount: 65, completedCount: 0, totalCount: 65 },
    priorityBreakdown: [],
    tasksPerMember: [],
    overdueTasks,
    costAggregation: { totalCost: 0, completedCost: 0, activeCost: 0, tasksWithCost: 0 },
    archivedSummary: [],
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return within(screen.getByText("Overdue").parentElement!);
}

it("counts the overdue tasks when all of them are listed", () => {
  expect(renderDashboard(lateTasks(19)).getByText("19")).toBeInTheDocument();
});

it("says there may be more when the server listed as many as it can", () => {
  expect(renderDashboard(lateTasks(20)).getByText("20+")).toBeInTheDocument();
});

it("still says so once one of the listed tasks is ticked", () => {
  const [ticked, ...rest] = lateTasks(20);
  const heading = renderDashboard([{ ...ticked, completed: true }, ...rest]);
  expect(heading.getByText("19+")).toBeInTheDocument();
});
