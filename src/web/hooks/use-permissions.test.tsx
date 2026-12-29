import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectRole, WorkspaceRole } from "@/shared/types/roles";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { OfflineError } from "@/web/lib/api/client";
import {
  projectMembersQuery,
  workspaceMembersQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import { projectMemberFixture } from "@/web/test-fixtures";

import { useProjectPermissions, useWorkspacePermissions } from "./use-permissions";

const ME = "user-me";
const WORKSPACE_MEMBERS = "/api/workspaces/ws-1/members";
const PROJECT_MEMBERS = "/api/projects/proj-1/members";
const LISTED_AT = Date.parse("2026-01-01T00:00:00.000Z");

const apiGet = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>());

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: { get: apiGet },
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-me" } } }),
}));

type Answer = { members: unknown[] } | "fails" | "has no connection" | "never answers";

const answers = new Map<string, Answer>();
let client: QueryClient;

const workspaceMember = (userId: string, role: WorkspaceRole): WorkspaceMember => ({
  id: `wm-${userId}`,
  userId,
  role,
  joinedAt: "2026-01-01T00:00:00.000Z",
  user: { id: userId, name: userId, email: `${userId}@test.co` },
});

const onProject = (role: ProjectRole) => ({
  members: [
    projectMemberFixture({ id: "pm-other", userId: "user-other", role: "admin" }),
    projectMemberFixture({ id: "pm-me", userId: ME, role }),
  ],
});

const notOnProject = {
  members: [projectMemberFixture({ id: "pm-other", userId: "user-other", role: "admin" })],
};

function openWorkspaceAs(
  role: WorkspaceRole | undefined,
  { allowMemberProjectCreation = true } = {}
) {
  const workspace = { id: "ws-1", name: "Acme", slug: "acme", ownerId: "user-owner" };
  client.setQueryData(
    workspacesQuery().queryKey,
    { workspaces: [{ ...workspace, role, memberCount: 2 }] },
    { updatedAt: LISTED_AT }
  );
  client.setQueryData(workspaceQuery("ws-1").queryKey, {
    workspace: { ...workspace, policy: { allowMemberProjectCreation } },
  });
}

function saveWorkspaceMembers(members: WorkspaceMember[], updatedAt: number) {
  client.setQueryData(workspaceMembersQuery("ws-1").queryKey, { members }, { updatedAt });
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/acme/projects/proj-1"]}>
        <Routes>
          <Route path="/w/:workspaceSlug/*" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const renderWorkspacePermissions = () =>
  renderHook(() => useWorkspacePermissions(), { wrapper }).result;

const renderProjectPermissions = () =>
  renderHook(() => useProjectPermissions("proj-1"), { wrapper }).result;

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  answers.clear();
  apiGet.mockReset().mockImplementation((path) => {
    const answer = answers.get(path) ?? "never answers";
    if (answer === "fails") return Promise.reject(new Error("Service unavailable"));
    if (answer === "has no connection") return Promise.reject(new OfflineError());
    if (answer === "never answers") return new Promise(() => undefined);
    return Promise.resolve(answer);
  });
});

afterEach(() => {
  onlineManager.setOnline(true);
});

const memberListStates = [
  ["is slow", { status: "pending", fetchStatus: "fetching" }, () => undefined],
  [
    "fails",
    { status: "error", fetchStatus: "idle" },
    () => void answers.set(WORKSPACE_MEMBERS, "fails"),
  ],
  [
    "can't be fetched offline",
    { status: "pending", fetchStatus: "paused" },
    () => onlineManager.setOnline(false),
  ],
] as const;

describe.each(memberListStates)("when the workspace member list %s", (_name, state, arrange) => {
  const memberListSettles = () =>
    waitFor(() =>
      expect(client.getQueryState(workspaceMembersQuery("ws-1").queryKey)).toMatchObject(state)
    );

  const workspaceAccess = {
    owner: { isWorkspaceOwner: true, canManageWorkspace: true, canDeleteWorkspace: true },
    admin: { isWorkspaceOwner: false, canManageWorkspace: true, canDeleteWorkspace: false },
    member: { isWorkspaceOwner: false, canManageWorkspace: false, canDeleteWorkspace: false },
  };

  it.each(["owner", "admin", "member"] as const)(
    "a workspace %s has the right permissions on first render and after",
    async (role) => {
      arrange();
      openWorkspaceAs(role, { allowMemberProjectCreation: false });
      const expected = {
        workspaceRole: role,
        isResolved: true,
        canCreateProject: role !== "member",
        ...workspaceAccess[role],
      };

      const result = renderWorkspacePermissions();
      expect(result.current).toMatchObject(expected);

      await memberListSettles();
      expect(result.current).toMatchObject(expected);
    }
  );

  it.each([
    ["admin", { isProjectAdmin: true, canEditTasks: true, canEditColumns: true }],
    ["member", { isProjectAdmin: false, canEditTasks: true, canEditColumns: false }],
    ["viewer", { isProjectAdmin: false, canEditTasks: false, canEditColumns: false }],
  ] as const)(
    "a project %s who is a plain workspace member keeps that role",
    async (role, expected) => {
      arrange();
      openWorkspaceAs("member");
      client.setQueryData(projectMembersQuery("proj-1").queryKey, onProject(role));

      const result = renderProjectPermissions();
      await memberListSettles();

      expect(result.current).toMatchObject({
        projectRole: role,
        isResolved: true,
        canViewProject: true,
        ...expected,
      });
    }
  );
});

describe("when the workspaces list and the member list disagree", () => {
  it("follows the member list once it is the newer of the two", () => {
    openWorkspaceAs("admin");
    saveWorkspaceMembers([workspaceMember(ME, "member")], LISTED_AT + 1);

    expect(renderWorkspacePermissions().current.workspaceRole).toBe("member");
  });

  it("follows the workspaces list over an older saved member list", () => {
    openWorkspaceAs("member");
    saveWorkspaceMembers([workspaceMember(ME, "admin")], LISTED_AT - 1);

    expect(renderWorkspacePermissions().current.workspaceRole).toBe("member");
  });

  it("denies everything to someone a newer member list no longer has", () => {
    openWorkspaceAs("admin", { allowMemberProjectCreation: false });
    saveWorkspaceMembers([workspaceMember("user-owner", "owner")], LISTED_AT + 1);
    client.setQueryData(projectMembersQuery("proj-1").queryKey, onProject("admin"));

    expect(renderProjectPermissions().current).toMatchObject({
      workspaceRole: null,
      projectRole: null,
      isResolved: true,
      canCreateProject: false,
      canViewProject: false,
      canEditTasks: false,
      isProjectAdmin: false,
    });
  });
});

describe("when no list carries your workspace role", () => {
  it("withholds admin controls without refusing anything for good", () => {
    openWorkspaceAs(undefined, { allowMemberProjectCreation: false });

    expect(renderWorkspacePermissions().current).toMatchObject({
      workspaceRole: null,
      isResolved: false,
      canManageWorkspace: false,
      canDeleteWorkspace: false,
      canCreateProject: true,
    });
  });
});

describe("canCreateProject", () => {
  it("lets a member create a project while the workspace allows it", () => {
    openWorkspaceAs("member", { allowMemberProjectCreation: true });

    expect(renderWorkspacePermissions().current.canCreateProject).toBe(true);
  });

  it("isn't granted by being an admin of some project", () => {
    openWorkspaceAs("member", { allowMemberProjectCreation: false });
    client.setQueryData(projectMembersQuery("proj-1").queryKey, onProject("admin"));

    expect(renderProjectPermissions().current).toMatchObject({
      isProjectAdmin: true,
      canCreateProject: false,
    });
  });
});

describe("project roster", () => {
  const unavailable = [
    ["failed", () => void answers.set(PROJECT_MEMBERS, "fails")],
    ["offline", () => onlineManager.setOnline(false)],
  ] as const;

  const loading = ["loading", (): void => undefined] as const;

  describe.each([loading, ...unavailable])("%s", (rosterStatus, arrange) => {
    it.each(["owner", "admin"] as const)("leaves a workspace %s in charge", async (role) => {
      arrange();
      openWorkspaceAs(role);
      const result = renderProjectPermissions();

      await waitFor(() => expect(result.current.rosterStatus).toBe(rosterStatus));
      expect(result.current).toMatchObject({
        isResolved: true,
        isProjectAdmin: true,
        canEditTasks: true,
      });
    });
  });

  it("keeps edit controls, but no admin ones, while a plain member's roster loads", () => {
    openWorkspaceAs("member");

    expect(renderProjectPermissions().current).toMatchObject({
      rosterStatus: "loading",
      isResolved: false,
      isProjectAdmin: false,
      canEditTasks: true,
      canViewProject: true,
    });
  });

  it("counts as loading, and asks for nothing, until the project is known", () => {
    openWorkspaceAs("member");

    const { result } = renderHook(() => useProjectPermissions(undefined), { wrapper });

    expect(result.current).toMatchObject({ rosterStatus: "loading", isResolved: false });
    const asked = apiGet.mock.calls.map(([path]) => path);
    expect(asked).toContain(WORKSPACE_MEMBERS);
    expect(asked.filter((path) => path.startsWith("/api/projects/"))).toEqual([]);
  });

  it.each(unavailable)("%s offers a plain member viewing only", async (rosterStatus, arrange) => {
    arrange();
    openWorkspaceAs("member");
    const result = renderProjectPermissions();

    await waitFor(() => expect(result.current.rosterStatus).toBe(rosterStatus));
    expect(result.current).toMatchObject({
      projectRole: null,
      isResolved: false,
      isProjectAdmin: false,
      canEditTasks: false,
      canViewProject: true,
    });
  });

  it.each([
    ["admin", true],
    ["member", true],
    ["viewer", false],
  ] as const)("gives a project %s their role after a retry", async (role, canEditTasks) => {
    answers.set(PROJECT_MEMBERS, "fails");
    openWorkspaceAs("member");
    const result = renderProjectPermissions();
    await waitFor(() => expect(result.current.rosterStatus).toBe("failed"));

    answers.set(PROJECT_MEMBERS, onProject(role));
    act(() => result.current.retryRoster());

    await waitFor(() => expect(result.current.rosterStatus).toBe("ready"));
    expect(result.current).toMatchObject({ projectRole: role, isResolved: true, canEditTasks });
  });

  it("doesn't hand edit controls back while a retry is still running", async () => {
    answers.set(PROJECT_MEMBERS, "fails");
    openWorkspaceAs("member");
    const result = renderProjectPermissions();
    await waitFor(() => expect(result.current.rosterStatus).toBe("failed"));

    answers.set(PROJECT_MEMBERS, "never answers");
    act(() => result.current.retryRoster());

    await waitFor(() => expect(result.current.rosterStatus).toBe("loading"));
    expect(result.current.canEditTasks).toBe(false);
  });

  it("can be retried when the server is unreachable but the browser says it is online", async () => {
    answers.set(PROJECT_MEMBERS, "has no connection");
    openWorkspaceAs("member");
    const result = renderProjectPermissions();

    await waitFor(() => expect(result.current.rosterStatus).toBe("failed"));
  });

  it("loads by itself when the connection returns", async () => {
    onlineManager.setOnline(false);
    answers.set(PROJECT_MEMBERS, onProject("member"));
    openWorkspaceAs("member");
    const result = renderProjectPermissions();
    await waitFor(() => expect(result.current.rosterStatus).toBe("offline"));

    act(() => onlineManager.setOnline(true));

    await waitFor(() => expect(result.current.projectRole).toBe("member"));
    expect(result.current.canEditTasks).toBe(true);
  });

  it("keeps using a saved roster when refreshing it fails", async () => {
    client.setQueryData(projectMembersQuery("proj-1").queryKey, onProject("viewer"));
    answers.set(PROJECT_MEMBERS, "fails");
    openWorkspaceAs("member");
    const result = renderProjectPermissions();

    act(() => result.current.retryRoster());
    await waitFor(() =>
      expect(client.getQueryState(projectMembersQuery("proj-1").queryKey)?.status).toBe("error")
    );

    expect(result.current).toMatchObject({
      rosterStatus: "ready",
      projectRole: "viewer",
      canEditTasks: false,
    });
  });

  it("refuses a workspace member who isn't on the project", () => {
    client.setQueryData(projectMembersQuery("proj-1").queryKey, notOnProject);
    openWorkspaceAs("member");

    expect(renderProjectPermissions().current).toMatchObject({
      projectRole: null,
      isResolved: true,
      canViewProject: false,
      canEditTasks: false,
    });
  });
});
