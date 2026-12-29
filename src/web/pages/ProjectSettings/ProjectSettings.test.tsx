import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskGroup } from "@/shared/types/api";
import type { ProjectRole } from "@/shared/types/roles";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import { deliveryFixture, webhookFixture } from "@/web/components/webhooks/webhook-fixtures";
import type { RosterStatus } from "@/web/hooks/use-permissions";
import { ApiError } from "@/web/lib/api/client";
import { projectMemberFixture, taskGroupFixture } from "@/web/test-fixtures";

import ProjectSettings from "./ProjectSettings";

vi.setConfig({ testTimeout: 15000 });

const mockNavigate = vi.fn();

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockApiGet = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApiPatch = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApiPost = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const mockApiDelete = vi.fn<(...args: unknown[]) => Promise<unknown>>();

vi.mock("@/web/lib/api/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client");
  const apiFn = Object.assign(vi.fn(), {
    get: (...args: unknown[]) => mockApiGet(...args),
    post: (...args: unknown[]) => mockApiPost(...args),
    put: vi.fn(),
    patch: (...args: unknown[]) => mockApiPatch(...args),
    delete: (...args: unknown[]) => mockApiDelete(...args),
  });
  return { ...actual, api: apiFn };
});

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({
    data: {
      user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null },
      session: { id: "sess-1" },
    },
  }),
}));

const mockUseProject = vi.fn();

vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: (): unknown => mockUseProject(),
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: {
      id: "ws-1",
      name: "Test Workspace",
      slug: "test-workspace",
      theme: "default",
    },
    members: [
      {
        id: "m-1",
        userId: "user-1",
        role: "owner",
        user: { id: "user-1", name: "Alice", email: "alice@test.com" },
      },
      {
        id: "m-2",
        userId: "user-2",
        role: "member",
        user: { id: "user-2", name: "Bob", email: "bob@test.com" },
      },
    ],
    refetch: vi.fn(),
  }),
}));

const mockUseProjectPermissions = vi.fn();
const mockRetryRoster = vi.fn();

vi.mock("@/web/hooks/use-permissions", () => ({
  useProjectPermissions: (...args: unknown[]): unknown => mockUseProjectPermissions(...args),
}));

vi.mock("@/web/hooks/use-project-cover", () => ({
  useProjectCover: () => ({
    coverUrl: null,
    coverUploading: false,
    handleCoverUpload: vi.fn(),
    handleCoverRemove: vi.fn(),
  }),
}));

vi.mock("@/web/hooks/use-reduced-motion", () => ({
  usePrefersReducedMotion: () => true,
}));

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
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: "proj-1",
    name: "Test Project",
    description: "A test project",
    status: "active" as const,
    workspaceId: "ws-1",
    theme: null,
    icon: null,
    coverImageKey: null,
    coverImagePosition: null,
    budget: null,
    ...overrides,
  };
}

function makeTaskGroup(
  id: string,
  name: string,
  position: string,
  overrides: Partial<TaskGroup> = {}
): TaskGroup {
  return taskGroupFixture({
    id,
    name,
    color: "oklch(0.6368 0.2078 25.33)",
    position,
    taskCount: 0,
    ...overrides,
  });
}

function makeProjectMember(
  id: string,
  userId: string,
  name: string,
  email: string,
  role: ProjectRole = "member"
) {
  return projectMemberFixture({ id, userId, role, user: { name, email } });
}

function setupDefaultMocks(
  overrides: {
    project?: Record<string, unknown>;
    members?: ReturnType<typeof makeProjectMember>[];
    taskGroups?: TaskGroup[];
    isProjectAdmin?: boolean;
    isResolved?: boolean;
    rosterStatus?: RosterStatus;
  } = {}
) {
  const project = makeProject(overrides.project);
  const members = overrides.members ?? [
    makeProjectMember("pm-1", "user-1", "Alice", "alice@test.com", "admin"),
  ];
  const taskGroups = overrides.taskGroups ?? [
    makeTaskGroup("tg-1", "To Do", "a"),
    makeTaskGroup("tg-2", "In Progress", "b"),
    makeTaskGroup("tg-3", "Done", "c", { isCompletionGroup: true }),
  ];

  mockUseProject.mockReturnValue({
    project,
    members,
    taskGroups,
    tasks: [],
    refetch: vi.fn(),
  });

  mockUseProjectPermissions.mockReturnValue({
    workspaceRole: "owner",
    isWorkspaceOwner: true,
    isWorkspaceAdmin: true,
    canManageWorkspace: true,
    canDeleteWorkspace: true,
    projectRole: "admin",
    isProjectAdmin: overrides.isProjectAdmin ?? true,
    canEditTasks: true,
    canViewProject: true,
    isResolved: overrides.isResolved ?? true,
    rosterStatus: overrides.rosterStatus ?? "ready",
    retryRoster: mockRetryRoster,
  });
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={["/w/test-workspace/p/proj-1/settings"]}>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>{children}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>
    );
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  const user = userEvent.setup({ delay: null });
  render(
    <Wrapper>
      <ProjectSettings />
    </Wrapper>
  );
  return { user };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockApiPatch.mockImplementation((_path, body) =>
    Promise.resolve({ project: { ...makeProject(), ...(body as object) } })
  );
  mockApiPost.mockResolvedValue({});
  mockApiDelete.mockResolvedValue({});
  mockApiGet.mockResolvedValue({ members: [] });

  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProjectSettings", () => {
  describe("permission guard", () => {
    it("shows permission denied alert when user is not a project admin", () => {
      setupDefaultMocks({ isProjectAdmin: false });
      renderPage();

      expect(
        screen.getByText("You do not have permission to manage project settings.")
      ).toBeInTheDocument();
    });

    it("does not render tabs when user is not a project admin", () => {
      setupDefaultMocks({ isProjectAdmin: false });
      renderPage();

      expect(screen.queryByRole("tab", { name: "General" })).not.toBeInTheDocument();
    });

    const DENIAL = "You do not have permission to manage project settings.";

    it("asks for the permissions of the project it shows", () => {
      setupDefaultMocks();
      renderPage();

      expect(mockUseProjectPermissions).toHaveBeenCalledWith("proj-1");
    });

    it("shows a spinner while the project roster is loading", () => {
      setupDefaultMocks({ isProjectAdmin: false, isResolved: false, rosterStatus: "loading" });
      renderPage();

      expect(screen.getByRole("status")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    });

    it("offers a retry when the project roster failed to load", async () => {
      setupDefaultMocks({ isProjectAdmin: false, isResolved: false, rosterStatus: "failed" });
      const { user } = renderPage();

      expect(screen.getByRole("alert")).toHaveTextContent("Your role in this project didn't load.");
      expect(screen.queryByRole("status")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(mockRetryRoster).toHaveBeenCalledTimes(1);
    });

    it("says it needs a connection when the project roster was never saved", () => {
      setupDefaultMocks({ isProjectAdmin: false, isResolved: false, rosterStatus: "offline" });
      renderPage();

      expect(screen.getByText("You’re offline")).toBeInTheDocument();
    });

    it.each(["loading", "failed", "offline"] as const)(
      "neither refuses nor offers settings while the roster is %s",
      (rosterStatus) => {
        setupDefaultMocks({ isProjectAdmin: false, isResolved: false, rosterStatus });
        renderPage();

        expect(screen.queryByText(DENIAL)).not.toBeInTheDocument();
        expect(screen.queryByRole("tab", { name: "General" })).not.toBeInTheDocument();
      }
    );

    it("opens for a workspace admin even when the project roster failed", () => {
      setupDefaultMocks({ rosterStatus: "failed" });
      renderPage();

      expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
    });
  });

  describe("tab navigation", () => {
    it("renders all four tabs for project admins", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Members" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Task Groups" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Appearance" })).toBeInTheDocument();
    });

    it("shows General tab content by default", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByLabelText("Project Name")).toBeInTheDocument();
    });

    it("switches to Task Groups tab when clicked", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByText("+ Add Group")).toBeInTheDocument();
      });
    });

    it("switches to Appearance tab when clicked", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByText("Project Theme")).toBeInTheDocument();
      });
    });
  });

  describe("General tab", () => {
    it("renders form fields with project data pre-populated", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByLabelText("Project Name")).toHaveValue("Test Project");
      expect(screen.getByLabelText("Description")).toHaveValue("A test project");
    });

    it("renders status select with current project status", () => {
      setupDefaultMocks();
      renderPage();

      const statusSelect = screen.getByLabelText("Status");
      expect(statusSelect).toHaveValue("active");
    });

    it("renders budget field", () => {
      setupDefaultMocks({ project: { budget: 50000 } });
      renderPage();

      expect(screen.getByLabelText("Budget")).toHaveValue(500);
    });

    it("renders Save Changes button", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByRole("button", { name: "Save Changes" })).toBeInTheDocument();
    });

    it("calls API patch with correct data on form submission", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      const nameInput = screen.getByLabelText("Project Name");
      await user.clear(nameInput);
      await user.type(nameInput, "Renamed Project");

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith(
          "/api/projects/proj-1",
          expect.objectContaining({
            name: "Renamed Project",
            description: "A test project",
            status: "active",
            budget: null,
          })
        );
      });
    });

    it("trims name and description before sending", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      const nameInput = screen.getByLabelText("Project Name");
      await user.clear(nameInput);
      await user.type(nameInput, "  Trimmed Name  ");

      const descInput = screen.getByLabelText("Description");
      await user.clear(descInput);
      await user.type(descInput, "  Trimmed Desc  ");

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith(
          "/api/projects/proj-1",
          expect.objectContaining({
            name: "Trimmed Name",
            description: "Trimmed Desc",
          })
        );
      });
    });

    it("does not submit when name is empty", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      const nameInput = screen.getByLabelText("Project Name");
      await user.clear(nameInput);

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      expect(mockApiPatch).not.toHaveBeenCalled();
    });

    it("shows success toast after successful save", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(screen.getByText("Project settings updated.")).toBeInTheDocument();
      });
    });

    it("shows error alert when save fails", async () => {
      mockApiPatch.mockRejectedValueOnce(new ApiError(400, "Validation failed"));
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(screen.getByText("Validation failed")).toBeInTheDocument();
      });
    });

    it("shows Saving... text and disables button during save", async () => {
      let resolveApi!: (value: unknown) => void;
      mockApiPatch.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveApi = resolve;
          })
      );
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
      });

      resolveApi({ project: makeProject() });
    });

    it("converts budget to cents before sending", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      const budgetInput = screen.getByLabelText("Budget");
      await user.clear(budgetInput);
      await user.type(budgetInput, "250.50");

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith(
          "/api/projects/proj-1",
          expect.objectContaining({
            budget: 25050,
          })
        );
      });
    });

    it("sends null budget when field is empty", async () => {
      setupDefaultMocks({ project: { budget: 10000 } });
      const { user } = renderPage();

      const budgetInput = screen.getByLabelText("Budget");
      await user.clear(budgetInput);

      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith(
          "/api/projects/proj-1",
          expect.objectContaining({
            budget: null,
          })
        );
      });
    });

    it("offers to export the tasks as CSV", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByRole("button", { name: "Export tasks (CSV)" })).toBeEnabled();
    });

    it("renders Danger Zone with Delete Project button", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByText("Danger Zone")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Delete Project" })).toBeInTheDocument();
    });

    it("renders icon button for choosing a project icon", () => {
      setupDefaultMocks();
      renderPage();

      expect(screen.getByRole("button", { name: "Choose icon" })).toBeInTheDocument();
    });
  });

  describe("Members tab", () => {
    it("renders member count and Add Member button", async () => {
      setupDefaultMocks();
      mockApiGet.mockResolvedValue({
        members: [
          {
            id: "pm-1",
            userId: "user-1",
            role: "admin",
            addedAt: "2024-01-01T00:00:00Z",
            user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null },
          },
          {
            id: "pm-2",
            userId: "user-3",
            role: "member",
            addedAt: "2024-02-01T00:00:00Z",
            user: { id: "user-3", name: "Charlie", email: "charlie@test.com", image: null },
          },
        ],
      });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Members" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Add Member" })).toBeInTheDocument();
      });
    });

    it("says which people didn't load, instead of counting none", async () => {
      setupDefaultMocks();
      mockApiGet.mockRejectedValue(new Error("Broken"));
      const { user } = renderPage();
      await user.click(screen.getByRole("tab", { name: "Members" }));

      expect(await screen.findByText("Members didn’t load.")).toBeInTheDocument();
      expect(screen.queryByText("0 members")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Add Member" }));
      expect(screen.getByText("Workspace members didn’t load.")).toBeInTheDocument();
    });

    function seedTwoMembers() {
      mockApiGet.mockResolvedValue({
        members: [
          {
            id: "pm-1",
            userId: "user-1",
            role: "admin",
            addedAt: "2024-01-01T00:00:00Z",
            user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null },
          },
          {
            id: "pm-2",
            userId: "user-3",
            role: "member",
            addedAt: "2024-02-01T00:00:00Z",
            user: { id: "user-3", name: "Charlie", email: "charlie@test.com", image: null },
          },
        ],
      });
    }

    function dialogButton(dialog: HTMLElement, label: string) {
      const button = Array.from(dialog.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label
      );
      expect(button).toBeDefined();
      return button!;
    }

    async function openMembersTab() {
      const { user } = renderPage();
      await user.click(screen.getByRole("tab", { name: "Members" }));
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Actions for Charlie" })).toBeInTheDocument();
      });
      return user;
    }

    it("offers Change Role on another member's row", async () => {
      setupDefaultMocks();
      seedTwoMembers();
      const user = await openMembersTab();

      await user.click(screen.getByRole("button", { name: "Actions for Charlie" }));

      expect(await screen.findByRole("menuitem", { name: "Change Role" })).toBeInTheDocument();
    });

    it("hides Change Role on the signed-in user's own row but keeps Remove", async () => {
      setupDefaultMocks();
      seedTwoMembers();
      const user = await openMembersTab();

      await user.click(screen.getByRole("button", { name: "Actions for Alice" }));

      expect(await screen.findByRole("menuitem", { name: "Remove" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Change Role" })).not.toBeInTheDocument();
    });

    it("PATCHes the selected role and closes the dialog", async () => {
      setupDefaultMocks();
      seedTwoMembers();
      mockApiPatch.mockResolvedValue({ member: { userId: "user-3", role: "admin" } });
      const user = await openMembersTab();

      await user.click(screen.getByRole("button", { name: "Actions for Charlie" }));
      await user.click(await screen.findByRole("menuitem", { name: "Change Role" }));

      const select = await waitFor(() => {
        const el = document.getElementById("change-proj-role");
        expect(el?.closest("dialog")).toHaveAttribute("open");
        return el as HTMLElement;
      });
      expect(select).toHaveValue("member");

      await user.selectOptions(select, "admin");
      await user.click(dialogButton(select.closest("dialog")!, "Update Role"));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith("/api/projects/proj-1/members/user-3", {
          role: "admin",
        });
      });
      await waitFor(() => {
        expect(select.closest("dialog")).not.toHaveAttribute("open");
      });
    });

    it("keeps the dialog open and shows the server's reason when the change fails", async () => {
      setupDefaultMocks();
      seedTwoMembers();
      mockApiPatch.mockRejectedValue(
        new Error("This member's role changed while you were editing. Please retry.")
      );
      const user = await openMembersTab();

      await user.click(screen.getByRole("button", { name: "Actions for Charlie" }));
      await user.click(await screen.findByRole("menuitem", { name: "Change Role" }));
      const dialog = await waitFor(() => {
        const el = document.getElementById("change-proj-role")?.closest("dialog");
        expect(el).toHaveAttribute("open");
        return el as HTMLElement;
      });
      await user.click(dialogButton(dialog, "Update Role"));

      expect(
        await screen.findByText("This member's role changed while you were editing. Please retry.")
      ).toBeInTheDocument();
      expect(dialog).toHaveAttribute("open");
    });
  });

  describe("Task Groups tab", () => {
    it("renders group count text", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByText("3 groups")).toBeInTheDocument();
      });
    });

    it("shows Auto-complete badge for completion groups", async () => {
      setupDefaultMocks({
        taskGroups: [
          makeTaskGroup("tg-1", "To Do", "a"),
          makeTaskGroup("tg-2", "Done", "b", { isCompletionGroup: true }),
        ],
      });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByText("Auto-complete")).toBeInTheDocument();
      });
    });

    it("renders reorder buttons for each group", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        const moveUpButtons = screen.getAllByRole("button", { name: "Move up" });
        const moveDownButtons = screen.getAllByRole("button", { name: "Move down" });
        expect(moveUpButtons).toHaveLength(3);
        expect(moveDownButtons).toHaveLength(3);
      });
    });

    it("disables Move up on first group and Move down on last group", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        const moveUpButtons = screen.getAllByRole("button", { name: "Move up" });
        const moveDownButtons = screen.getAllByRole("button", { name: "Move down" });
        expect(moveUpButtons[0]).toBeDisabled();
        expect(moveDownButtons[moveDownButtons.length - 1]).toBeDisabled();
      });
    });

    it("shows + Add Group button and opens create dialog", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByText("+ Add Group")).toBeInTheDocument();
      });

      await user.click(screen.getByText("+ Add Group"));

      await waitFor(() => {
        expect(screen.getByText("Create Task Group")).toBeInTheDocument();
      });
    });

    it("shows empty state when there are no task groups", async () => {
      setupDefaultMocks({ taskGroups: [] });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByText("No task groups")).toBeInTheDocument();
        expect(
          screen.getByText(
            "Create task groups to organize your project tasks into columns or categories."
          )
        ).toBeInTheDocument();
      });
    });

    it("renders edit and delete buttons for each group", async () => {
      setupDefaultMocks({
        taskGroups: [makeTaskGroup("tg-1", "To Do", "a"), makeTaskGroup("tg-2", "Done", "b")],
      });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Edit To Do" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Delete To Do" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Edit Done" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Delete Done" })).toBeInTheDocument();
      });
    });

    it("disables delete button when only one group exists", async () => {
      setupDefaultMocks({
        taskGroups: [makeTaskGroup("tg-1", "To Do", "a")],
      });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Task Groups" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Delete To Do" })).toBeDisabled();
      });
    });
  });

  describe("Appearance tab", () => {
    it("renders Project Theme heading and description", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByText("Project Theme")).toBeInTheDocument();
        expect(
          screen.getByText(
            "Override the workspace theme for this project. All project members will see this theme when viewing the project."
          )
        ).toBeInTheDocument();
      });
    });

    it("shows inherited workspace theme text when no project override", async () => {
      setupDefaultMocks({ project: { theme: null } });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByText(/Currently inheriting the workspace theme/)).toBeInTheDocument();
      });
    });

    it("shows Use Workspace Theme button when project has a theme override", async () => {
      setupDefaultMocks({ project: { theme: "noir" } });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Use Workspace Theme/ })).toBeInTheDocument();
      });
    });

    it("calls API to reset theme when Use Workspace Theme is clicked", async () => {
      setupDefaultMocks({ project: { theme: "noir" } });
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Use Workspace Theme/ })).toBeInTheDocument();
      });

      await user.click(screen.getByRole("button", { name: /Use Workspace Theme/ }));

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith("/api/projects/proj-1", { theme: null });
      });
    });

    it("calls API patch when a theme is selected", async () => {
      setupDefaultMocks();
      const { user } = renderPage();

      await user.click(screen.getByRole("tab", { name: "Appearance" }));

      await waitFor(() => {
        expect(screen.getByText("Noir")).toBeInTheDocument();
      });

      const noirButton = screen.getByText("Noir").closest("button");
      expect(noirButton).not.toBeNull();
      await user.click(noirButton!);

      await waitFor(() => {
        expect(mockApiPatch).toHaveBeenCalledWith("/api/projects/proj-1", { theme: "noir" });
      });
    });
  });

  describe("Webhooks tab", () => {
    const LIST_URL = "/api/projects/proj-1/webhooks";
    const webhook = webhookFixture({ projectId: "proj-1" });

    async function openWebhooksTab(webhooks = [webhook]) {
      setupDefaultMocks();
      mockApiGet.mockImplementation((path) => {
        if (path === LIST_URL) return Promise.resolve({ webhooks });
        if (path === `${LIST_URL}/wh-1`) {
          return Promise.resolve({ webhook, deliveries: [deliveryFixture()] });
        }
        return Promise.resolve({ members: [] });
      });
      const { user } = renderPage();
      await user.click(screen.getByRole("tab", { name: "Webhooks" }));
      return user;
    }

    async function openDetail() {
      const user = await openWebhooksTab();
      await user.click(await screen.findByRole("button", { name: "View Build bot details" }));
      await screen.findByRole("button", { name: "Send Test" });
      return user;
    }

    it("tells the admin when the project has no webhooks", async () => {
      await openWebhooksTab([]);
      expect(
        await screen.findByText(/start receiving event notifications for this project/)
      ).toBeInTheDocument();
    });

    it("creates a webhook without offering a project choice and shows its secret once", async () => {
      mockApiPost.mockResolvedValue({ webhook: { ...webhook, secret: "whsec_new" } });
      const user = await openWebhooksTab();
      await user.click(await screen.findByRole("button", { name: "Create Webhook" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByLabelText("Name")).toBeInTheDocument();
      expect(within(dialog).queryByLabelText("Project scope")).not.toBeInTheDocument();
      expect(
        within(dialog).getByRole("checkbox", { name: "workspace.member_joined" })
      ).toBeDisabled();

      await user.type(within(dialog).getByLabelText("Name"), "Build bot");
      await user.type(within(dialog).getByLabelText("URL"), "https://example.com/hook");
      await user.click(within(dialog).getByRole("checkbox", { name: "task.created" }));
      await user.click(within(dialog).getByRole("button", { name: "Create Webhook" }));

      await user.click(await within(dialog).findByRole("button", { name: "Show secret" }));
      expect(within(dialog).getByText("whsec_new")).toBeInTheDocument();
      expect(mockApiPost).toHaveBeenCalledWith(LIST_URL, {
        name: "Build bot",
        url: "https://example.com/hook",
        events: ["task.created"],
      });
      await user.click(within(dialog).getByRole("button", { name: "Done" }));
      expect(screen.queryByText("whsec_new")).not.toBeInTheDocument();
    });

    it("shows deliveries without a scope, which is always this project", async () => {
      await openDetail();
      expect(screen.getByRole("cell", { name: "task.completed" })).toBeInTheDocument();
      expect(screen.getByText("Subscribed Events")).toBeInTheDocument();
      expect(screen.queryByText("Scope")).not.toBeInTheDocument();
    });

    it("disables a webhook without sending a project", async () => {
      mockApiPatch.mockResolvedValue({ webhook: { ...webhook, active: false } });
      const user = await openDetail();
      await user.click(screen.getByRole("button", { name: "Edit" }));
      const dialog = screen.getByRole("dialog");
      await user.click(within(dialog).getByRole("checkbox", { name: "Active" }));
      await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(mockApiPatch.mock.calls).toStrictEqual([
        [
          `${LIST_URL}/wh-1`,
          {
            name: "Build bot",
            url: "https://example.com/hook",
            events: ["task.created", "task.updated"],
            active: false,
          },
        ],
      ]);
    });

    it("returns to the list after deleting", async () => {
      const user = await openDetail();
      await user.click(screen.getByRole("button", { name: "Delete" }));
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
      expect(await screen.findByRole("button", { name: "Create Webhook" })).toBeInTheDocument();
      expect(mockApiDelete).toHaveBeenCalledWith(`${LIST_URL}/wh-1`);
    });

    it("disables every write while offline", async () => {
      await openDetail();
      act(() => onlineManager.setOnline(false));
      try {
        for (const name of ["Edit", "Send Test", "Delete"]) {
          const button = screen.getByRole("button", { name });
          expect(button).toBeDisabled();
          expect(button).toHaveAttribute("title", "Needs a connection");
        }
      } finally {
        act(() => onlineManager.setOnline(true));
      }
    });
  });
});
