import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceLayout } from "@/web/components/shell/WorkspaceLayout";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import {
  workspaceMembersQuery,
  workspaceProjectsQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import ProjectList from "@/web/pages/Projects/ProjectList";
import WorkspaceMembers from "@/web/pages/WorkspaceSettings/WorkspaceMembers";

import Dashboard from "./Dashboard";

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada", email: "ada@test.co" } } }),
}));

const PROJECTS = workspaceProjectsQuery("ws-1").path;
const MEMBERS = workspaceMembersQuery("ws-1").path;

const replies = new Map<string, unknown>();
let asked: string[];
let client: QueryClient;

const kites = {
  id: "proj-1",
  workspaceId: "ws-1",
  name: "Kites",
  description: null,
  status: "active",
  icon: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  memberCount: 1,
  taskGroupCount: 3,
};
const ada = {
  id: "wm-1",
  userId: "user-1",
  role: "owner",
  joinedAt: "2026-01-01T00:00:00.000Z",
  user: { id: "user-1", name: "Ada", email: "ada@test.co" },
};

function open(page: ReactElement) {
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/w/acme"]}>
          <Routes>
            <Route path="/w/:workspaceSlug" element={page} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const requestsFor = (path: string) => asked.filter((url) => url === path).length;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

beforeEach(() => {
  localStorage.clear();
  asked = [];
  replies.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } });
  const workspace = { id: "ws-1", name: "Acme", slug: "acme", ownerId: "user-1" };
  client.setQueryData(workspacesQuery().queryKey, {
    workspaces: [{ ...workspace, role: "owner" }],
  });
  client.setQueryData(workspaceQuery("ws-1").queryKey, {
    workspace: { ...workspace, policy: { allowMemberProjectCreation: true } },
  });
  client.setQueryData(queryKeys.workspaces.dashboard("ws-1"), {
    projects: [],
    taskCounts: { activeCount: 5, completedCount: 0, totalCount: 5 },
    priorityBreakdown: [],
    tasksPerMember: [],
    overdueTasks: [],
    costAggregation: { totalCost: 0, completedCost: 0, activeCost: 0, tasksWithCost: 0 },
    archivedSummary: [],
  });
  vi.stubGlobal("fetch", (url: string) => {
    asked.push(url);
    const reply = replies.get(url);
    return Promise.resolve(
      reply ? Response.json(reply) : Response.json({ error: "Broken" }, { status: 500 })
    );
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

const PLACES = [
  ["the sidebar", <WorkspaceLayout />, "Projects", PROJECTS, { projects: [kites] }, "Kites"],
  ["the dashboard", <Dashboard />, "Projects", PROJECTS, { projects: [kites] }, "Kites"],
  ["the Projects page", <ProjectList />, "Projects", PROJECTS, { projects: [kites] }, "Kites"],
  ["the Members page", <WorkspaceMembers />, "Members", MEMBERS, { members: [ada] }, "ada@test.co"],
] as const;

describe.each(PLACES)("%s", (_place, page, what, path, reply, shown) => {
  it("says the list didn't load, and shows it after a retry", async () => {
    open(page);

    const notice = (await screen.findByText(`${what} didn’t load.`)).closest("[role=alert]");
    expect(screen.queryByText(/No projects yet|0 members/)).not.toBeInTheDocument();

    replies.set(path, reply);
    await userEvent.click(within(notice as HTMLElement).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(`${what} didn’t load.`)).not.toBeInTheDocument();
  });

  it("says a list never saved on this device needs a connection", async () => {
    onlineManager.setOnline(false);
    open(page);

    expect(
      await screen.findByText(new RegExp(`^${what} aren’t saved on this device`))
    ).toBeInTheDocument();
    expect(screen.queryByText(/No projects yet|0 members/)).not.toBeInTheDocument();
  });
});

it.each([
  ["the dashboard", <Dashboard />],
  ["the Projects page", <ProjectList />],
])("%s asks for a failing project list only as often as one load retries", async (_, page) => {
  open(page);
  await waitFor(() => expect(requestsFor(PROJECTS)).toBeGreaterThan(0));
  await settle();
  expect(requestsFor(PROJECTS)).toBe(2);
});

it("the dashboard says there are no projects once the server said so", async () => {
  replies.set(PROJECTS, { projects: [] });
  open(<Dashboard />);
  expect(await screen.findByText("No projects yet")).toBeInTheDocument();
});
