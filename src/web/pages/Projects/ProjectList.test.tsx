import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { workspaceProjectsQuery } from "@/web/lib/queries";

const mockNavigate = vi.fn();

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@/web/lib/api/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client");
  return {
    ...actual,
    api: Object.assign(vi.fn(), {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    }),
  };
});

const mockToast = vi.fn();
vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/web/hooks/use-document-title", () => ({
  useDocumentTitle: vi.fn(),
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({
    data: { user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null } },
  }),
}));

const PROJECTS = workspaceProjectsQuery("ws-1");
const mockWorkspaceContextValue = {
  workspace: { id: "ws-1", name: "Test Workspace", slug: "test" },
  members: [
    {
      userId: "user-1",
      user: { id: "user-1", name: "Alice", email: "alice@test.com" },
      role: "owner",
    },
  ],
  refetchProjects: vi.fn(),
  refetch: vi.fn(),
  projectsStatus: "ready",
};

vi.mock("@/web/contexts/WorkspaceContext", async () => {
  const actual = await vi.importActual<typeof import("@/web/contexts/WorkspaceContext")>(
    "@/web/contexts/WorkspaceContext"
  );
  return {
    ...actual,
    useWorkspace: () => ({
      ...mockWorkspaceContextValue,
      projects: useQuery({ ...PROJECTS, enabled: false }).data?.projects ?? [],
    }),
  };
});

vi.mock("@/web/components/project/CreateProjectDialog", () => ({
  CreateProjectDialog: ({
    open,
    onClose,
  }: {
    workspaceId: string;
    open: boolean;
    onClose: () => void;
    onCreated: (id: string) => void;
  }) =>
    open ? (
      <div data-testid="create-project-dialog">
        <span>Create Project Dialog</span>
        <button onClick={onClose}>Close dialog</button>
      </div>
    ) : null,
}));

vi.mock("@/web/components/ui/IconDisplay", () => ({
  IconDisplay: ({ name }: { name: string | null | undefined }) => (
    <span data-testid="icon-display">{name ?? "fallback"}</span>
  ),
}));

import { api } from "@/web/lib/api/client";
const mockPatch = api.patch as Mock<(path: string, body: object) => Promise<unknown>>;
const mockDelete = api.delete as ReturnType<typeof vi.fn>;

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.IntersectionObserver =
  IntersectionObserverStub as unknown as typeof IntersectionObserver;

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

const { default: ProjectList } = await import("./ProjectList");

function makeProject(overrides: Partial<WorkspaceProject> & { id: string }): WorkspaceProject {
  return {
    name: `Project ${overrides.id}`,
    status: "active",
    workspaceId: "ws-1",
    description: null,
    icon: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    memberCount: 3,
    taskGroupCount: 3,
    ...overrides,
  };
}

function renderProjectList(projects: WorkspaceProject[] = []) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(PROJECTS.queryKey, { projects });
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ProjectList />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return { user };
}

describe("ProjectList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPatch.mockImplementation((path: string, body: object) =>
      Promise.resolve({ project: { ...makeProject({ id: path.split("/")[3] }), ...body } })
    );
    mockDelete.mockResolvedValue({});
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("rendering project cards", () => {
    it("renders a card for each project showing its name and member count, and no task count", () => {
      const projects = [
        makeProject({ id: "p1", name: "Alpha", memberCount: 2 }),
        makeProject({ id: "p2", name: "Beta", memberCount: 1 }),
        makeProject({ id: "p3", name: "Gamma", memberCount: 1 }),
      ];

      renderProjectList(projects);

      expect(screen.getByText("Alpha")).toBeInTheDocument();
      expect(screen.getByText("Beta")).toBeInTheDocument();
      expect(screen.getByText("Gamma")).toBeInTheDocument();

      expect(screen.getByText("2 members")).toBeInTheDocument();
      expect(screen.getAllByText("1 member")).toHaveLength(2);
      expect(screen.queryByText(/tasks?\b.*member/)).not.toBeInTheDocument();
    });

    it("shows status badge for each project", async () => {
      const projects = [
        makeProject({ id: "p1", name: "Active Project", status: "active" }),
        makeProject({ id: "p2", name: "Archived Project", status: "archived" }),
      ];

      const { user } = renderProjectList(projects);

      expect(screen.getByText("active")).toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: /Archived/i }));
      expect(await screen.findByText("archived")).toBeInTheDocument();
    });

    it("shows project description when present", () => {
      const projects = [
        makeProject({ id: "p1", name: "With Desc", description: "A detailed project description" }),
      ];

      renderProjectList(projects);

      expect(screen.getByText("A detailed project description")).toBeInTheDocument();
    });

    it("navigates to project board when card is clicked", async () => {
      const projects = [makeProject({ id: "p1", name: "Clickable" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByText("Clickable"));

      expect(mockNavigate).toHaveBeenCalledWith("/w/test/projects/p1/board");
    });
  });

  describe("empty state", () => {
    it("shows empty state when no projects exist", () => {
      renderProjectList([]);

      expect(screen.getByText("No projects yet")).toBeInTheDocument();
      expect(
        screen.getByText("Create your first project to start tracking tasks")
      ).toBeInTheDocument();
    });

    it("shows Create Project button in empty state", () => {
      renderProjectList([]);

      const emptyStateBtn = screen.getByRole("button", { name: "Create Project" });
      expect(emptyStateBtn).toBeInTheDocument();
    });
  });

  describe("create project dialog", () => {
    it("opens CreateProjectDialog when header button is clicked", async () => {
      const projects = [makeProject({ id: "p1" })];
      const { user } = renderProjectList(projects);

      const newBtn = screen.getByRole("button", { name: /New Project/i });
      await user.click(newBtn);

      await waitFor(() => {
        expect(screen.getByTestId("create-project-dialog")).toBeInTheDocument();
      });
      expect(screen.getByText("Create Project Dialog")).toBeInTheDocument();
    });

    it("opens CreateProjectDialog from empty state button", async () => {
      const { user } = renderProjectList([]);

      await user.click(screen.getByRole("button", { name: "Create Project" }));

      await waitFor(() => {
        expect(screen.getByTestId("create-project-dialog")).toBeInTheDocument();
      });
    });
  });

  describe("project action menu", () => {
    it("shows correct menu items when action button is clicked", async () => {
      const projects = [makeProject({ id: "p1", name: "My Project" })];
      const { user } = renderProjectList(projects);

      const actionBtn = screen.getByRole("button", { name: "Project actions" });
      await user.click(actionBtn);

      const menu = await screen.findByRole("menu");
      expect(menu).toBeInTheDocument();

      const items = within(menu).getAllByRole("menuitem");
      expect(items).toHaveLength(7);

      expect(screen.getByRole("menuitem", { name: /Open project/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Rename/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Project settings/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Duplicate project/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Mark as completed/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Archive project/i })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: /Delete project/i })).toBeInTheDocument();
    });

    it("Open project navigates to project board", async () => {
      const projects = [makeProject({ id: "p1" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Open project/i }));

      expect(mockNavigate).toHaveBeenCalledWith("/w/test/projects/p1/board");
    });

    it("Project settings navigates to settings page", async () => {
      const projects = [makeProject({ id: "p1" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Project settings/i }));

      expect(mockNavigate).toHaveBeenCalledWith("/w/test/projects/p1/settings");
    });

    it("archived projects show restore option instead of archive", async () => {
      const projects = [makeProject({ id: "p1", status: "archived" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("tab", { name: /Archived/i }));

      const actionBtn = await screen.findByRole("button", { name: "Project actions" });
      await user.click(actionBtn);
      await screen.findByRole("menu");

      expect(screen.getByRole("menuitem", { name: /Restore project/i })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: /Archive project/i })).not.toBeInTheDocument();
    });
  });

  describe("favorite toggle", () => {
    it("shows 'Add to favorites' button that toggles to 'Remove from favorites'", async () => {
      const projects = [makeProject({ id: "p1", name: "Fav Project" })];
      const { user } = renderProjectList(projects);

      const addBtn = screen.getByRole("button", { name: "Add to favorites" });
      expect(addBtn).toBeInTheDocument();

      await user.click(addBtn);

      expect(screen.getByRole("button", { name: "Remove from favorites" })).toBeInTheDocument();
    });

    it("toggling favorite again removes it", async () => {
      const projects = [makeProject({ id: "p1" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Add to favorites" }));
      expect(screen.getByRole("button", { name: "Remove from favorites" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Remove from favorites" }));
      expect(screen.getByRole("button", { name: "Add to favorites" })).toBeInTheDocument();
    });
  });

  describe("archive project", () => {
    it("calls API to archive and shows success toast", async () => {
      const projects = [makeProject({ id: "p1", name: "To Archive" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Archive project/i }));

      expect(mockPatch).toHaveBeenCalledWith("/api/projects/p1", { status: "archived" });
      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith("Project archived", { variant: "success" })
      );
    });

    it("optimistically hides the project card", async () => {
      const projects = [
        makeProject({ id: "p1", name: "To Archive" }),
        makeProject({ id: "p2", name: "Stay Visible" }),
      ];
      const { user } = renderProjectList(projects);

      expect(screen.getByText("To Archive")).toBeInTheDocument();

      const actionBtns = screen.getAllByRole("button", { name: "Project actions" });
      await user.click(actionBtns[0]);
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Archive project/i }));

      expect(screen.queryByText("To Archive")).not.toBeInTheDocument();
      expect(screen.getByText("Stay Visible")).toBeInTheDocument();
    });

    it("rolls back and shows error toast when archive API call fails", async () => {
      mockPatch.mockRejectedValueOnce(new Error("Server error"));

      const projects = [makeProject({ id: "p1", name: "Rollback Project" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Archive project/i }));

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith("Failed to archive project", { variant: "error" });
      });

      expect(mockToast).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Rollback Project")).toBeInTheDocument();
    });
  });

  describe("delete project", () => {
    it("clicking Delete opens confirmation dialog", async () => {
      const projects = [makeProject({ id: "p1", name: "Doomed Project" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");

      await user.click(screen.getByRole("menuitem", { name: /Delete project/i }));

      await waitFor(() => {
        expect(
          screen.getByText(/This will permanently delete all tasks and data/)
        ).toBeInTheDocument();
      });
      const projectNameElements = screen.getAllByText("Doomed Project");
      expect(projectNameElements.length).toBeGreaterThanOrEqual(2);
    });

    it("confirming delete calls API and shows success toast", async () => {
      const projects = [makeProject({ id: "p1", name: "Doomed Project" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");
      await user.click(screen.getByRole("menuitem", { name: /Delete project/i }));

      await waitFor(() => {
        expect(
          screen.getByText(/This will permanently delete all tasks and data/)
        ).toBeInTheDocument();
      });

      const confirmBtn = await waitFor(() =>
        screen.getByRole("button", { name: "Delete Project" })
      );
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(mockDelete).toHaveBeenCalledWith("/api/projects/p1");
      });
      expect(mockToast).toHaveBeenCalledWith("Project deleted", { variant: "success" });
      expect(screen.queryByText("Doomed Project")).not.toBeInTheDocument();
    });

    it("cancelling delete does not call API", async () => {
      const projects = [makeProject({ id: "p1", name: "Safe Project" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");
      await user.click(screen.getByRole("menuitem", { name: /Delete project/i }));

      await waitFor(() => {
        expect(
          screen.getByText(/This will permanently delete all tasks and data/)
        ).toBeInTheDocument();
      });

      const cancelBtn = await waitFor(() => screen.getByRole("button", { name: "Cancel" }));
      await user.click(cancelBtn);

      expect(mockDelete).not.toHaveBeenCalled();
    });

    it("shows error toast when delete fails", async () => {
      mockDelete.mockRejectedValueOnce(new Error("Server error"));

      const projects = [makeProject({ id: "p1", name: "Error Project" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");
      await user.click(screen.getByRole("menuitem", { name: /Delete project/i }));

      await waitFor(() => {
        expect(
          screen.getByText(/This will permanently delete all tasks and data/)
        ).toBeInTheDocument();
      });

      const deleteBtn = await waitFor(() => screen.getByRole("button", { name: "Delete Project" }));
      await user.click(deleteBtn);

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith("Failed to delete project", { variant: "error" });
      });
    });
  });

  describe("rename project", () => {
    it("opens rename dialog when Rename menu item is clicked", async () => {
      const projects = [makeProject({ id: "p1", name: "Old Name" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");
      await user.click(screen.getByRole("menuitem", { name: /Rename/i }));

      await waitFor(() => {
        expect(screen.getByText("Rename Project")).toBeInTheDocument();
      });

      const input = screen.getByPlaceholderText("Project name");
      expect(input).toHaveValue("Old Name");
    });

    it("calls API with new name and shows success toast", async () => {
      const projects = [makeProject({ id: "p1", name: "Old Name" })];
      const { user } = renderProjectList(projects);

      await user.click(screen.getByRole("button", { name: "Project actions" }));
      await screen.findByRole("menu");
      await user.click(screen.getByRole("menuitem", { name: /Rename/i }));

      await waitFor(() => {
        expect(screen.getByText("Rename Project")).toBeInTheDocument();
      });

      const input = screen.getByPlaceholderText("Project name");
      await user.clear(input);
      await user.type(input, "New Name");

      const renameBtn = await waitFor(() => screen.getByRole("button", { name: "Rename" }));
      await user.click(renameBtn);

      await waitFor(() => {
        expect(mockPatch).toHaveBeenCalledWith("/api/projects/p1", { name: "New Name" });
      });
      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith("Project renamed", { variant: "success" })
      );
      expect(screen.getByText("New Name")).toBeInTheDocument();
    });
  });

  describe("breadcrumbs", () => {
    it("shows workspace name and Projects breadcrumb", () => {
      renderProjectList([makeProject({ id: "p1" })]);

      expect(screen.getByText("Test Workspace")).toBeInTheDocument();

      const breadcrumbNav = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(within(breadcrumbNav).getByText("Projects")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Projects", level: 3 })).toBeInTheDocument();
    });
  });
});
