import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectMember } from "@/shared/types/api";
import type { WorkspaceRole } from "@/shared/types/roles";
import { ThemeSwitcher } from "@/web/components/theme/ThemeSwitcher";
import {
  ThemeControlProvider,
  type ThemeControlValue,
  ThemeOverrideProvider,
} from "@/web/contexts/ThemeControlContext";
import { projectMembersQuery } from "@/web/lib/queries";
import { projectMemberFixture } from "@/web/test-fixtures";

const ME = "user-me";

const access: { workspaceRole: WorkspaceRole | null; roster: ProjectMember[] | "fails" } = {
  workspaceRole: "member",
  roster: [],
};

const patch = vi.hoisted(() => vi.fn());

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-me" } } }),
}));

vi.mock("@/web/components/ui/ToastContext", () => {
  const toast = vi.fn();
  return { useToast: () => ({ toast }) };
});

vi.mock("@/web/lib/api/client", () => ({
  ApiError: class ApiError extends Error {},
  apiErrorMessage: (_err: unknown, fallback: string) => fallback,
  api: {
    get: () =>
      access.roster === "fails"
        ? Promise.reject(new Error("Service unavailable"))
        : Promise.resolve({ members: access.roster }),
  },
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) => requests.map((request): unknown => patch(request)),
}));

const project = {
  id: "proj-1",
  name: "Launch",
  status: "active",
  workspaceId: "ws-1",
  theme: null,
};

vi.mock("@/web/contexts/ProjectContext", () => ({
  ProjectProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useProject: () => ({
    project,
    members: [],
    tasks: [],
    refetch: vi.fn(),
  }),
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
    role: access.workspaceRole,
    members: [],
  }),
}));

vi.mock("@/web/hooks/use-project-cover", () => ({
  useProjectCover: () => ({ coverUrl: null, coverAttribution: null, coverUploading: false }),
}));
vi.mock("@/web/hooks/use-recents", () => ({ useRecents: () => ({ addRecent: () => undefined }) }));
vi.mock("@/web/components/cover/CoverImage", () => ({ CoverImage: () => null }));
vi.mock("@/web/components/project/TaskFilterBar", () => ({ TaskFilterBar: () => null }));
vi.mock("@/web/components/project/ImportIcsDialog", () => ({ ImportIcsDialog: () => null }));
vi.mock("@/web/components/task/detail/TaskDetailPanel", () => ({ TaskDetailPanel: () => null }));

const { ProjectLayout } = await import("./ProjectLayout");

const workspaceControl: ThemeControlValue = {
  scope: "workspace",
  canEdit: false,
  effectiveTheme: "default",
  setTheme: vi.fn(),
  hasProjectOverride: false,
  isPending: false,
};

function Shell() {
  const [override, setOverride] = useState<ThemeControlValue | null>(null);
  return (
    <ThemeControlProvider value={override ?? workspaceControl}>
      <ThemeOverrideProvider onOverride={setOverride}>
        <ThemeSwitcher />
        <Routes>
          <Route path="/w/:slug/projects/:projectId/*" element={<ProjectLayout />} />
        </Routes>
      </ThemeOverrideProvider>
    </ThemeControlProvider>
  );
}

function renderProject() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/acme/projects/proj-1/board"]}>
        <Shell />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client };
}

const rosterStatus = (client: QueryClient) =>
  client.getQueryState(projectMembersQuery("proj-1").queryKey)?.status;

const themeButton = () => screen.queryByRole("button", { name: /^Theme:/ });

beforeEach(() => {
  vi.clearAllMocks();
  patch.mockResolvedValue({ status: "queued" });
  access.workspaceRole = "member";
  access.roster = [projectMemberFixture({ userId: "user-owner", role: "admin" })];
});

describe("ProjectLayout theme switcher", () => {
  it.each(["owner", "admin"] as const)(
    "lets a workspace %s who isn't on the project change its theme",
    async (role) => {
      access.workspaceRole = role;
      const user = userEvent.setup();
      renderProject();

      await user.click(await screen.findByRole("button", { name: /^Theme:/ }));
      expect(await screen.findByText("Project Theme")).toBeInTheDocument();
      await user.click(screen.getByRole("menuitem", { name: "Noir" }));

      await waitFor(() =>
        expect(patch).toHaveBeenCalledWith(
          expect.objectContaining({ path: "/api/projects/proj-1", body: { theme: "noir" } })
        )
      );
    }
  );

  it("shows the switcher to a project admin who is a plain workspace member", async () => {
    access.roster = [projectMemberFixture({ userId: ME, role: "admin" })];
    renderProject();

    expect(await screen.findByRole("button", { name: /^Theme:/ })).toBeInTheDocument();
  });

  it.each(["member", "viewer"] as const)("hides the switcher from a project %s", async (role) => {
    access.roster = [projectMemberFixture({ userId: ME, role })];
    renderProject();

    expect(await screen.findByRole("tab", { name: "Board" })).toBeInTheDocument();
    expect(themeButton()).not.toBeInTheDocument();
  });

  it("hides the switcher from a project admin who has left the workspace", async () => {
    access.workspaceRole = null;
    access.roster = [projectMemberFixture({ userId: ME, role: "admin" })];
    renderProject();

    expect(await screen.findByRole("tab", { name: "Board" })).toBeInTheDocument();
    expect(themeButton()).not.toBeInTheDocument();
  });

  it.each(["owner", "admin"] as const)(
    "keeps the switcher for a workspace %s when the project roster fails",
    async (role) => {
      access.workspaceRole = role;
      access.roster = "fails";
      const { client } = renderProject();

      await waitFor(() => expect(rosterStatus(client)).toBe("error"));
      expect(themeButton()).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }
  );

  it("hides the switcher from a plain member when the project roster fails", async () => {
    access.roster = "fails";
    renderProject();

    expect(await screen.findByRole("alert")).toHaveTextContent("Your role in this project");
    expect(themeButton()).not.toBeInTheDocument();
  });
});
