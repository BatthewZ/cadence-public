import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Workspace } from "@/web/contexts/WorkspaceContext";

import Workspaces from "./Workspaces";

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

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({
    data: {
      user: { id: "user-1", name: "Alice Smith", email: "alice@test.com", image: null },
    },
  }),
  signOut: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/web/hooks/use-document-title", () => ({
  useDocumentTitle: vi.fn(),
}));

vi.mock("@/web/hooks/use-invitation-actions", () => ({
  useInvitationActions: () => ({
    accept: vi.fn(),
    dismiss: vi.fn(),
    isAccepting: false,
  }),
}));

vi.mock("@/web/hooks/use-theme", () => ({
  useThemeApplication: vi.fn().mockReturnValue("default"),
  useTheme: () => ({ theme: "default", setTheme: vi.fn(), themes: ["default"] }),
  STORAGE_KEY: "theme",
  THEMES: ["default"],
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useOptionalWorkspace: () => null,
}));

vi.mock("@/web/components/ui/AppShell", () => ({
  useOptionalAppShell: () => null,
}));

vi.mock("@/web/lib/query-client", () => ({
  queryClient: { clear: vi.fn() },
}));

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: vi.fn(), dismiss: vi.fn(), dismissAll: vi.fn() }),
}));

import { api } from "@/web/lib/api/client";

type ApiMock = ReturnType<typeof vi.fn> & {
  mockImplementation(fn: (path: string, body?: unknown) => Promise<unknown>): void;
};
const mockGet = api.get as ApiMock;
const mockPost = api.post as ApiMock;

function makeWorkspace(overrides: Partial<Workspace> & { id: string }): Workspace {
  return {
    name: "Default Workspace",
    slug: "default-workspace",
    description: undefined,
    ownerId: "user-1",
    memberCount: 1,
    theme: null,
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  };
}

function renderWorkspaces() {
  const Wrapper = createWrapper();
  const user = userEvent.setup();
  render(
    <Wrapper>
      <Workspaces />
    </Wrapper>
  );
  return { user };
}

async function openCreateDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Create Workspace/i }));
  await waitFor(() => {
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
  });
}

describe("Workspaces", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((path: string) => {
      if (path === "/api/invitations/pending") {
        return Promise.resolve({ invitations: [] });
      }
      if (path === "/api/workspaces") {
        return Promise.resolve({ workspaces: [] });
      }
      return Promise.resolve({});
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders workspace cards with name, member count, and description", async () => {
    const workspaces = [
      makeWorkspace({
        id: "ws-1",
        name: "Engineering",
        slug: "engineering",
        description: "Core engineering team",
        memberCount: 12,
      }),
      makeWorkspace({
        id: "ws-2",
        name: "Marketing",
        slug: "marketing",
        description: "Marketing campaigns",
        memberCount: 5,
      }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Engineering")).toBeInTheDocument();
    });

    expect(screen.getByText("Core engineering team")).toBeInTheDocument();
    expect(screen.getByText("12 members")).toBeInTheDocument();

    expect(screen.getByText("Marketing")).toBeInTheDocument();
    expect(screen.getByText("Marketing campaigns")).toBeInTheDocument();
    expect(screen.getByText("5 members")).toBeInTheDocument();
  });

  it("shows empty state when user has no workspaces", async () => {
    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    expect(
      screen.getByText(/Workspaces are where your team organizes projects/)
    ).toBeInTheDocument();
    expect(screen.getByText("Get started by creating your first workspace.")).toBeInTheDocument();
  });

  it("Create Workspace button in empty state opens the dialog", async () => {
    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    await openCreateDialog(user);

    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByLabelText("URL")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toBeInTheDocument();
  });

  it("New Workspace card in grid opens the dialog", async () => {
    const workspaces = [
      makeWorkspace({ id: "ws-1", name: "Engineering", slug: "engineering", memberCount: 3 }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Engineering")).toBeInTheDocument();
    });

    await user.click(screen.getByText("New Workspace"));

    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toBeInTheDocument();
    });
  });

  it("shows validation errors when submitting empty create workspace form", async () => {
    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    await openCreateDialog(user);

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(screen.getByText("Name is required")).toBeInTheDocument();
    });

    expect(
      screen.getByText("URL must contain only lowercase letters, numbers, and hyphens")
    ).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("auto-generates slug from name input", async () => {
    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    await openCreateDialog(user);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "My Cool Workspace" } });

    await waitFor(() => {
      expect(screen.getByLabelText("URL")).toHaveValue("my-cool-workspace");
    });
  });

  it("submits the form with valid data and navigates to new workspace", async () => {
    mockPost.mockResolvedValue({
      workspace: makeWorkspace({ id: "ws-new", name: "My Team", slug: "my-team" }),
    });

    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    await openCreateDialog(user);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "My Team" } });

    await waitFor(() => {
      expect(screen.getByLabelText("URL")).toHaveValue("my-team");
    });

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith("/api/workspaces", {
        name: "My Team",
        slug: "my-team",
      });
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/w/my-team/dashboard");
    });
  });

  it("navigates to the workspace dashboard when a card is clicked", async () => {
    const workspaces = [
      makeWorkspace({ id: "ws-1", name: "Engineering", slug: "engineering", memberCount: 8 }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Engineering")).toBeInTheDocument();
    });

    await user.click(screen.getByText("Engineering"));

    expect(mockNavigate).toHaveBeenCalledWith("/w/engineering/dashboard");
  });

  it("saves workspace slug to localStorage when navigating", async () => {
    const workspaces = [
      makeWorkspace({ id: "ws-1", name: "Design", slug: "design", memberCount: 4 }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Design")).toBeInTheDocument();
    });

    await user.click(screen.getByText("Design"));

    expect(localStorage.getItem("lastWorkspaceSlug")).toBe("design");
  });

  it("renders the UserMenu with account menu trigger", async () => {
    const workspaces = [makeWorkspace({ id: "ws-1", name: "Test", slug: "test", memberCount: 1 })];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Test")).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Account menu" })).toBeInTheDocument();
  });

  it("opens UserMenu dropdown on click", async () => {
    const workspaces = [makeWorkspace({ id: "ws-1", name: "Test", slug: "test", memberCount: 1 })];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    const { user } = renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Test")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Account menu" }));

    expect(await screen.findByText("Sign Out")).toBeInTheDocument();
    expect(screen.queryByText("Account Settings")).not.toBeInTheDocument();
  });

  it("displays singular 'member' for count of 1", async () => {
    const workspaces = [makeWorkspace({ id: "ws-1", name: "Solo", slug: "solo", memberCount: 1 })];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Solo")).toBeInTheDocument();
    });

    expect(screen.getByText("1 member")).toBeInTheDocument();
  });

  it("displays plural 'members' for count greater than 1", async () => {
    const workspaces = [makeWorkspace({ id: "ws-1", name: "Team", slug: "team", memberCount: 7 })];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Team")).toBeInTheDocument();
    });

    expect(screen.getByText("7 members")).toBeInTheDocument();
  });

  it("displays 0 members when memberCount is undefined", async () => {
    const workspaces = [
      makeWorkspace({ id: "ws-1", name: "Empty", slug: "empty", memberCount: undefined }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Empty")).toBeInTheDocument();
    });

    expect(screen.getByText("0 members")).toBeInTheDocument();
  });

  it("displays greeting with user first name", async () => {
    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    });

    const greetingHeading = screen.getByRole("heading", { level: 3 });
    expect(greetingHeading.textContent).toContain("Alice");
  });

  it("shows a loading spinner while workspaces are being fetched", () => {
    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return new Promise(() => {});
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("shows error alert when workspace fetch fails", async () => {
    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.reject(new Error("Network error"));
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Network error")).toBeInTheDocument();
    });
  });

  it("shows workspace initial letter in the card avatar", async () => {
    const workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", slug: "alpha", memberCount: 2 }),
      makeWorkspace({ id: "ws-2", name: "Beta", slug: "beta", memberCount: 3 }),
    ];

    mockGet.mockImplementation((path: string) => {
      if (path === "/api/workspaces") return Promise.resolve({ workspaces });
      if (path === "/api/invitations/pending") return Promise.resolve({ invitations: [] });
      return Promise.resolve({});
    });

    renderWorkspaces();

    await waitFor(() => {
      expect(screen.getByText("Alpha")).toBeInTheDocument();
    });

    const alphaCard = screen.getByText("Alpha").closest("button")!;
    expect(within(alphaCard).getByText("A")).toBeInTheDocument();

    const betaCard = screen.getByText("Beta").closest("button")!;
    expect(within(betaCard).getByText("B")).toBeInTheDocument();
  });
});
