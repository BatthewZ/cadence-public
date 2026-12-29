import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPatch = vi.fn();
vi.mock("@/web/lib/api/client", () => ({
  api: {
    patch: (...args: unknown[]) => mockPatch(...args) as unknown,
  },
}));

const mockToast = vi.fn();
vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: mockToast }),
}));

import type { WorkspaceDetail } from "@/web/contexts/WorkspaceContext";
import { queryKeys } from "@/web/lib/query-keys";

import { MemberPermissionsCard } from "./MemberPermissionsCard";

function makeWorkspace(allowMemberProjectCreation: boolean): WorkspaceDetail {
  return {
    id: "ws-1",
    name: "Test Workspace",
    slug: "test-workspace",
    ownerId: "user-1",
    policy: { allowMemberProjectCreation },
  };
}

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function renderCard(allowMemberProjectCreation = true) {
  const workspace = makeWorkspace(allowMemberProjectCreation);
  queryClient.setQueryData(queryKeys.workspaces.detail(workspace.id), { workspace });
  render(<MemberPermissionsCard workspace={workspace} />, { wrapper });
  return workspace;
}

function cachedPolicy(workspaceId: string) {
  return queryClient.getQueryData<{ workspace: WorkspaceDetail }>(
    queryKeys.workspaces.detail(workspaceId)
  )?.workspace.policy;
}

describe("MemberPermissionsCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
  });

  it("reflects the current policy in the toggle's state", () => {
    renderCard(true);

    expect(screen.getByRole("switch", { name: /members can create projects/i })).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });

  it("reflects a disabled policy", () => {
    renderCard(false);

    expect(screen.getByRole("switch", { name: /members can create projects/i })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  it("sends only the changed toggle as a policy patch", async () => {
    mockPatch.mockResolvedValue({ workspace: makeWorkspace(false) });
    const workspace = renderCard(true);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith(`/api/workspaces/${workspace.id}`, {
        policy: { allowMemberProjectCreation: false },
      });
    });
  });

  it("updates the cached workspace optimistically", async () => {
    let resolvePatch: (value: unknown) => void = () => {};
    mockPatch.mockImplementation(() => new Promise((resolve) => (resolvePatch = resolve)));
    const workspace = renderCard(true);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));

    await waitFor(() => {
      expect(cachedPolicy(workspace.id)?.allowMemberProjectCreation).toBe(false);
    });

    resolvePatch({ workspace: makeWorkspace(false) });
  });

  it("rolls the cached policy back when the request fails", async () => {
    mockPatch.mockRejectedValue(new Error("nope"));
    const workspace = renderCard(true);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));

    await waitFor(() => {
      expect(cachedPolicy(workspace.id)?.allowMemberProjectCreation).toBe(true);
    });
  });

  it("undoes only the switch when refused, not a rename that arrived meanwhile", async () => {
    let refuse: (error: Error) => void = () => {};
    mockPatch.mockImplementation(() => new Promise((_, reject) => (refuse = reject)));
    const workspace = renderCard(true);
    const key = queryKeys.workspaces.detail(workspace.id);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    queryClient.setQueryData<{ workspace: WorkspaceDetail }>(
      key,
      (old) => old && { workspace: { ...old.workspace, name: "Renamed" } }
    );
    refuse(new Error("nope"));

    await waitFor(() => expect(cachedPolicy(workspace.id)?.allowMemberProjectCreation).toBe(true));
    expect(queryClient.getQueryData(key)).toMatchObject({ workspace: { name: "Renamed" } });
  });

  it("tells the admin when the change did not stick", async () => {
    mockPatch.mockRejectedValue(new Error("nope"));
    renderCard(true);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.stringMatching(/could not update/i), {
        variant: "error",
      });
    });
  });

  it("confirms a successful change", async () => {
    mockPatch.mockResolvedValue({ workspace: makeWorkspace(false) });
    renderCard(true);

    await userEvent.click(screen.getByRole("switch", { name: /members can create projects/i }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.stringMatching(/updated/i), {
        variant: "success",
      });
    });
  });

  it("explains what turning the toggle off actually does", () => {
    renderCard(true);

    expect(screen.getByText(/duplicate/i)).toBeInTheDocument();
  });
});
