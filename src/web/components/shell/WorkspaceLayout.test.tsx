import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const roster = vi.hoisted(() => ({ role: null as string | null }));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-me" } } }),
}));

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/web/lib/api/client", () => ({
  api: { get: () => Promise.resolve({ workspaces: [] }) },
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: {
      id: "ws-1",
      name: "Acme",
      slug: "acme",
      theme: null,
      policy: { allowMemberProjectCreation: true },
    },
    role: roster.role ?? undefined,
    members: [],
    projects: [],
    refetch: vi.fn(),
  }),
}));

vi.mock("@/web/hooks/use-workspace-freshness", () => ({ useWorkspaceFreshness: () => undefined }));
vi.mock("@/web/components/notification/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/web/components/sync/SyncStatusBadge", () => ({ SyncStatusBadge: () => null }));
vi.mock("@/web/components/shell/workspace/SidebarNav", () => ({
  SIDEBAR_PROJECT_LIMIT: 5,
  SidebarNav: () => null,
}));
vi.mock("@/web/components/shell/workspace/WorkspaceSwitcher", () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock("@/web/components/project/CreateProjectDialog", () => ({
  CreateProjectDialog: () => null,
}));

const { WorkspaceLayout } = await import("./WorkspaceLayout");

function renderLayout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/acme/dashboard"]}>
        <WorkspaceLayout />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  roster.role = null;
});

describe("WorkspaceLayout theme switcher", () => {
  it.each(["owner", "admin"])("is offered to a workspace %s", (role) => {
    roster.role = role;
    renderLayout();

    expect(screen.getByRole("button", { name: /^Theme:/ })).toBeInTheDocument();
  });

  it.each([
    ["a plain member", "member"],
    ["anyone whose role isn't known", null],
  ])("is hidden from %s", (_who, role) => {
    roster.role = role;
    renderLayout();

    expect(screen.getByRole("button", { name: "Search workspace" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Theme:/ })).not.toBeInTheDocument();
  });
});
