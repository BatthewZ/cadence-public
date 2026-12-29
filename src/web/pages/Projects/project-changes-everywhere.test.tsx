import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceRole } from "@/shared/types/roles";
import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { ProjectLayout } from "@/web/components/shell/ProjectLayout";
import { WorkspaceLayout } from "@/web/components/shell/WorkspaceLayout";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { activeOutbox, startOfflineRuntime, stopOfflineRuntime } from "@/web/lib/offline/runtime";
import {
  projectQuery,
  workspaceProjectsQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import ProjectBoard from "@/web/pages/ProjectBoard/ProjectBoard";
import ProjectSettings from "@/web/pages/ProjectSettings/ProjectSettings";
import { projectMemberFixture, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import ProjectList from "./ProjectList";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5_000 });

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada", email: "ada@acme.test" } } }),
}));
vi.mock("@/web/components/notification/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/web/hooks/use-reduced-motion", () => ({ usePrefersReducedMotion: () => true }));

const LAUNCH: WorkspaceProject = {
  id: "proj-1",
  workspaceId: "ws-1",
  name: "Launch",
  description: null,
  status: "active",
  icon: null,
  theme: null,
  position: "a1",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  memberCount: 2,
  taskGroupCount: 1,
};
const GROUP = taskGroupFixture({ id: "todo", name: "To Do", taskCount: 1 });
const TASK = taskFixture({ taskGroupId: "todo", title: "Weekly report" });

const server = {
  project: LAUNCH,
  role: "owner" as WorkspaceRole,
  roster: "loads" as "loads" | "fails",
  refuses: false,
  writes: [] as { path: string; body: unknown }[],
};

const workspace = () => ({
  id: "ws-1",
  name: "Acme",
  slug: "acme",
  ownerId: "user-9",
  theme: null,
  memberCount: 1,
  role: server.role,
});

function read(path: string): [number, unknown] {
  if (path === "/api/workspaces") return [200, { workspaces: [workspace()] }];
  if (path === "/api/workspaces/ws-1/projects") return [200, { projects: [server.project] }];
  if (path === "/api/workspaces/ws-1") {
    return [200, { workspace: { ...workspace(), policy: DEFAULT_WORKSPACE_POLICY } }];
  }
  if (path === "/api/workspaces/ws-1/members") {
    const user = { id: "user-1", name: "Ada", email: "ada@acme.test" };
    return [200, { members: [{ id: "m-1", userId: "user-1", role: server.role, user }] }];
  }
  if (path === "/api/projects/proj-1") return [200, { project: server.project }];
  if (path === "/api/projects/proj-1/members") {
    return server.roster === "fails"
      ? [503, { error: "Service unavailable" }]
      : [200, { members: [projectMemberFixture({ userId: "user-1", role: "member" })] }];
  }
  if (path === "/api/projects/proj-1/tasks") return [200, { tasks: [TASK] }];
  if (path.includes("/task-groups")) return [200, { taskGroups: [GROUP] }];
  return [200, { count: 0, labels: [], views: [], notifications: [], nextCursor: null }];
}

function answer(path: string, init?: RequestInit): Promise<Response> {
  const respond = ([status, body]: [number, unknown]) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );
  if ((init?.method ?? "GET") === "GET") return respond(read(path));
  const body = JSON.parse(init?.body as string) as Partial<WorkspaceProject>;
  server.writes.push({ path, body });
  if (server.refuses) return respond([403, { error: "Only admins can do that" }]);
  server.project = { ...server.project, ...body };
  return respond([200, { project: server.project }]);
}

let qc: QueryClient;

async function open(page: "projects" | "board" | "settings") {
  const project = page === "projects" ? "" : "/proj-1";
  const url = `/w/acme/projects${project}${page === "projects" ? "" : `/${page}`}`;
  await Promise.all([
    qc.prefetchQuery(workspacesQuery()),
    qc.prefetchQuery(workspaceQuery("ws-1")),
    qc.prefetchQuery(workspaceProjectsQuery("ws-1")),
    qc.prefetchQuery(projectQuery("proj-1")),
  ]);
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/w/:workspaceSlug" element={<WorkspaceLayout />}>
              <Route path="projects" element={<ProjectList />} />
              <Route path="projects/:projectId" element={<ProjectLayout />}>
                <Route path="board" element={<ProjectBoard />} />
                <Route path="settings" element={<ProjectSettings />} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
  await waitFor(() => expect(sidebarLink("Launch")).toBeInTheDocument());
  await waitFor(() => expect(qc.isFetching()).toBe(0));
}

const user = userEvent.setup({ delay: null });
const sidebarLink = (name: string) =>
  screen
    .queryAllByRole("link", { name })
    .find((link) => link.getAttribute("href") === "/w/acme/projects/proj-1");
const goOffline = () => act(() => onlineManager.setOnline(false));
const goOnline = () => act(() => onlineManager.setOnline(true));

async function renameInHeader(name: string) {
  await user.click(screen.getByTitle("Click to edit"));
  const input = screen
    .getAllByDisplayValue("Launch")
    .find((field) => field.id !== "proj-name") as HTMLElement;
  await user.clear(input);
  await user.paste(name);
  await user.keyboard("{Enter}");
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  localStorage.clear();
  onlineManager.setOnline(true);
  Object.assign(server, {
    project: LAUNCH,
    role: "owner",
    roster: "loads",
    refuses: false,
    writes: [],
  });
  vi.stubGlobal("fetch", vi.fn(answer));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  await startOfflineRuntime("user-1", qc);
});

afterEach(() => {
  cleanup();
  stopOfflineRuntime();
  qc.clear();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe("a project renamed in the header", () => {
  it("is renamed in the sidebar and the settings form too, before the server hears of it", async () => {
    await open("settings");
    goOffline();
    await renameInHeader("Lift-off");

    await waitFor(() => expect(sidebarLink("Lift-off")).toBeInTheDocument());
    expect(screen.getByTitle("Click to edit")).toHaveTextContent("Lift-off");
    expect(screen.getByLabelText("Project Name")).toHaveValue("Lift-off");
    expect(server.writes).toEqual([]);
  });

  it("gets its old name back everywhere when refused, and says so once", async () => {
    server.refuses = true;
    await open("settings");
    await renameInHeader("Lift-off");

    expect(await screen.findAllByText("Only admins can do that")).toHaveLength(1);
    expect(sidebarLink("Launch")).toBeInTheDocument();
    expect(screen.getByTitle("Click to edit")).toHaveTextContent("Launch");
    expect(screen.getByLabelText("Project Name")).toHaveValue("Launch");
  });

  it("keeps what was typed in the settings form", async () => {
    await open("settings");
    const description = screen.getByLabelText("Description", { selector: "#proj-desc" });
    await user.type(description, "Q3");
    await renameInHeader("Lift-off");
    await waitFor(() => expect(screen.getByLabelText("Project Name")).toHaveValue("Lift-off"));
    expect(description).toHaveValue("Q3");
  });
});

describe("a status changed from the project list", () => {
  const archive = async () => {
    await user.click(await screen.findByRole("button", { name: "Project actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive project" }));
  };

  it("is queued behind an edit made before it, and both are sent in order", async () => {
    await open("projects");
    goOffline();
    await user.click(await screen.findByRole("button", { name: "Project actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByDisplayValue("Launch");
    await user.clear(input);
    await user.paste("Lift-off");
    await user.keyboard("{Enter}");
    await screen.findByText("Project renamed");
    await archive();

    expect(await screen.findByRole("tab", { name: "Archived (1)" })).toBeInTheDocument();
    expect(sidebarLink("Lift-off")).toBeUndefined();
    await waitFor(() => expect(activeOutbox()?.getStatus().pending).toBe(2));
    expect(server.writes).toEqual([]);

    goOnline();
    await waitFor(() =>
      expect(server.writes).toEqual([
        { path: "/api/projects/proj-1", body: { name: "Lift-off" } },
        { path: "/api/projects/proj-1", body: { status: "archived" } },
      ])
    );
  });

  it("returns to its tab and the sidebar when refused", async () => {
    server.refuses = true;
    await open("projects");
    await archive();
    expect(await screen.findByText("Only admins can do that")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Active (1)" })).toBeInTheDocument();
    expect(sidebarLink("Launch")).toBeInTheDocument();
    expect(screen.queryByText("Project archived")).not.toBeInTheDocument();
  });
});

describe("a member whose project role didn't load", () => {
  beforeEach(() => {
    server.role = "member";
    server.roster = "fails";
  });

  it("is told so once, and gets the edit controls back by retrying", async () => {
    await open("board");
    expect(screen.getAllByText(/Your role in this project didn’t load/)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Task actions" })).not.toBeInTheDocument();

    server.roster = "loads";
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Task actions" })).toBeInTheDocument();
    expect(screen.queryByText(/Your role in this project/)).not.toBeInTheDocument();
  });

  it("is told so once on the settings page, which says it itself", async () => {
    await open("settings");
    const notices = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(notices).toEqual(["Your role in this project didn't load."]);
  });

  it("is told that editing needs a connection when it was never saved", async () => {
    await Promise.all([
      qc.prefetchQuery(workspacesQuery()),
      qc.prefetchQuery(workspaceQuery("ws-1")),
      qc.prefetchQuery(workspaceProjectsQuery("ws-1")),
      qc.prefetchQuery(projectQuery("proj-1")),
    ]);
    goOffline();
    await open("board");
    expect(screen.getByText(/once you’re back online/)).toBeInTheDocument();

    server.roster = "loads";
    goOnline();
    expect(await screen.findByRole("button", { name: "Task actions" })).toBeInTheDocument();
    expect(screen.queryByText(/back online/)).not.toBeInTheDocument();
  });
});
