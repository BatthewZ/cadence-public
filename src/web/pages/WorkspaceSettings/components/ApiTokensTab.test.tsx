import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { ToastProvider } from "@/web/components/ui/ToastContext";
import { api } from "@/web/lib/api/client";

import type { ApiTokenRow } from "./api-tokens/types";

vi.mock("@/web/lib/api/client", () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/web/hooks/use-workspace-projects", () => ({
  useWorkspaceProjects: () => projectsQuery,
}));

const NO_PROJECTS = { data: { projects: [] }, isPaused: false, isError: false };
let projectsQuery: object = NO_PROJECTS;

let mockCanManage = true;
let mockResolved = true;

vi.mock("@/web/hooks/use-permissions", () => ({
  useWorkspacePermissions: () => ({
    workspaceRole: mockCanManage ? "owner" : "member",
    isWorkspaceOwner: mockCanManage,
    isWorkspaceAdmin: mockCanManage,
    canManageWorkspace: mockCanManage,
    canDeleteWorkspace: mockCanManage,
    isResolved: mockResolved,
  }),
}));

const { ApiTokensTab } = await import("./ApiTokensTab");

const mockGet = api.get as Mock<(path: string) => Promise<unknown>>;

const TOKEN: ApiTokenRow = {
  id: "tok_1",
  userId: "user-1",
  workspaceId: "ws-1",
  name: "Slack integration",
  tokenPrefix: "cdn_pat_abcd",
  scopes: ["task:read"],
  projectScope: "all",
  projectIds: null,
  lastUsedAt: null,
  expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
  revokedAt: null,
  revokeAt: null,
  rotatedToId: null,
  status: "active",
  createdAt: new Date().toISOString(),
};

beforeEach(() => {
  projectsQuery = NO_PROJECTS;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );
  }
  const user = userEvent.setup();
  render(
    <Wrapper>
      <ApiTokensTab workspaceId="ws-1" />
    </Wrapper>
  );
  return { user };
}

const NOTICE = /Only workspace owners and admins can create or rotate API tokens/;

describe("ApiTokensTab — a token's status", () => {
  it("is the API's, so a rotated token past its grace period shows as revoked before the sweep", async () => {
    mockCanManage = true;
    mockResolved = true;
    mockGet.mockResolvedValue({
      tokens: [
        {
          ...TOKEN,
          status: "revoked",
          rotatedToId: "tok_2",
          revokeAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });
    renderTab();

    expect((await screen.findAllByText("Revoked")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  });
});

it("says the projects didn't load, and offers a retry, when choosing a token's projects", async () => {
  const refetch = vi.fn();
  projectsQuery = { data: undefined, isPaused: false, isError: true, refetch };
  mockGet.mockResolvedValue({ tokens: [TOKEN] });
  const { user } = renderTab();
  await user.click(screen.getByRole("button", { name: "New Token" }));
  await user.click(screen.getByRole("radio", { name: /Selected projects/ }));

  expect(screen.getByText("Projects didn’t load.")).toBeInTheDocument();
  expect(screen.queryByText("No projects in this workspace.")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(refetch).toHaveBeenCalledOnce();
});

describe("ApiTokensTab — issuance is owner/admin-only", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanManage = true;
    mockResolved = true;
    mockGet.mockResolvedValue({ tokens: [TOKEN] });
  });

  it("offers minting to an owner without showing the restriction notice", async () => {
    renderTab();

    expect(await screen.findByRole("button", { name: /New Token/ })).toBeEnabled();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("hides the mint control and explains why for a member", async () => {
    mockCanManage = false;
    renderTab();

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New Token/ })).not.toBeInTheDocument();
  });

  it("disables Rotate but leaves Revoke available to a member", async () => {
    mockCanManage = false;
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: `Actions for ${TOKEN.name}` }));

    expect(screen.getByRole("menuitem", { name: /Rotate/ })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByRole("menuitem", { name: /Revoke/ })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("keeps Rotate available to an owner", async () => {
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: `Actions for ${TOKEN.name}` }));

    expect(screen.getByRole("menuitem", { name: /Rotate/ })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("withholds the accusation until the role is known, but still fails closed", async () => {
    mockCanManage = false;
    mockResolved = false;
    renderTab();

    expect(await screen.findByText(TOKEN.name)).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New Token/ })).not.toBeInTheDocument();
  });

  it("does not tell an unresolved caller they cannot mint from the empty state", async () => {
    mockCanManage = false;
    mockResolved = false;
    mockGet.mockResolvedValue({ tokens: [] });
    renderTab();

    expect(await screen.findByText("No API tokens yet")).toBeInTheDocument();
    expect(
      screen.queryByText(/A workspace owner or admin can issue a token/)
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New Token/ })).not.toBeInTheDocument();
  });

  it("does not invite a member to generate a token from the empty state", async () => {
    mockCanManage = false;
    mockGet.mockResolvedValue({ tokens: [] });
    renderTab();

    expect(await screen.findByText("No API tokens yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New Token/ })).not.toBeInTheDocument();
    expect(screen.getByText(/A workspace owner or admin can issue a token/)).toBeInTheDocument();
  });
});
