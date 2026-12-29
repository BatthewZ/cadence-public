import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";

import WorkspaceMembers from "./WorkspaceMembers";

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
      user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null },
      session: { id: "sess-1" },
    },
  }),
}));

const mockMembers: WorkspaceMember[] = [
  {
    id: "member-1",
    userId: "user-1",
    role: "owner",
    joinedAt: "2025-01-01T00:00:00.000Z",
    user: { id: "user-1", name: "Alice", email: "alice@test.com", image: undefined },
  },
  {
    id: "member-2",
    userId: "user-2",
    role: "member",
    joinedAt: "2025-02-15T00:00:00.000Z",
    user: { id: "user-2", name: "Bob", email: "bob@test.com", image: undefined },
  },
  {
    id: "member-3",
    userId: "user-3",
    role: "admin",
    joinedAt: "2025-03-10T00:00:00.000Z",
    user: { id: "user-3", name: "Charlie", email: "charlie@test.com", image: undefined },
  },
];

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Test Workspace", slug: "test-workspace" },
    members: mockMembers,
    membersStatus: "ready",
  }),
}));

const mockToast = vi.fn();
vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: mockToast, dismiss: vi.fn(), dismissAll: vi.fn() }),
}));

const mockViewerRole = { value: "owner" as "owner" | "admin" | "member" };
vi.mock("@/web/hooks/use-permissions", () => ({
  useWorkspacePermissions: () => ({
    workspaceRole: mockViewerRole.value,
    isWorkspaceOwner: mockViewerRole.value === "owner",
    isWorkspaceAdmin: mockViewerRole.value !== "member",
    canManageWorkspace: mockViewerRole.value !== "member",
    canDeleteWorkspace: mockViewerRole.value === "owner",
  }),
}));

import { api, ApiError } from "@/web/lib/api/client";

const mockGet = api.get as ReturnType<typeof vi.fn>;
const mockPost = api.post as ReturnType<typeof vi.fn>;
const mockPatch = api.patch as ReturnType<typeof vi.fn>;
const mockDelete = api.delete as ReturnType<typeof vi.fn>;

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={["/w/test-workspace/settings/members"]}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  };
}

function setupDefaultMocks() {
  mockGet.mockImplementation((url: string): unknown => {
    if (url.includes("/invitations")) {
      return Promise.resolve({ invitations: [] });
    }
    return Promise.resolve({});
  });
}

function getDropdownTriggers(): HTMLElement[] {
  return screen
    .queryAllByRole("button")
    .filter(
      (btn) => btn.getAttribute("aria-haspopup") === "menu" && btn.textContent?.trim() === "..."
    );
}

describe("WorkspaceMembers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockViewerRole.value = "owner";
    setupDefaultMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders DataTable with member column headers", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    const thead = await waitFor(() => {
      const el = document.querySelector("thead");
      expect(el).not.toBeNull();
      return el!;
    });

    expect(within(thead).getByText("Member")).toBeInTheDocument();
    expect(within(thead).getByText("Email")).toBeInTheDocument();
    expect(within(thead).getByText("Role")).toBeInTheDocument();
    expect(within(thead).getByText("Joined")).toBeInTheDocument();
  });

  it("displays member names, emails, role badges, and member count", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("Charlie")).toBeInTheDocument();

    expect(screen.getByText("alice@test.com")).toBeInTheDocument();
    expect(screen.getByText("bob@test.com")).toBeInTheDocument();
    expect(screen.getByText("charlie@test.com")).toBeInTheDocument();

    const tbody = document.querySelector("tbody")!;
    expect(within(tbody).getByText("Owner")).toBeInTheDocument();
    expect(within(tbody).getByText("Admin")).toBeInTheDocument();
    expect(within(tbody).getByText("Member")).toBeInTheDocument();

    expect(screen.getByText("3 members")).toBeInTheDocument();
  });

  it("renders joined dates for members", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const date1 = new Date("2025-01-01T00:00:00.000Z").toLocaleDateString();
    const date2 = new Date("2025-02-15T00:00:00.000Z").toLocaleDateString();
    const date3 = new Date("2025-03-10T00:00:00.000Z").toLocaleDateString();

    expect(screen.getByText(date1)).toBeInTheDocument();
    expect(screen.getByText(date2)).toBeInTheDocument();
    expect(screen.getByText(date3)).toBeInTheDocument();
  });

  it("opens invite dialog with email input and submits invitation", async () => {
    mockPost.mockResolvedValue({});

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const inviteButton = screen.getByRole("button", { name: /invite member/i });
    await user.click(inviteButton);

    const emailInput = await waitFor(() => {
      const input = document.getElementById("invite-email") as HTMLInputElement;
      expect(input).not.toBeNull();
      return input;
    });

    await user.type(emailInput, "new@t.co");

    const sendButton = screen.getByRole("button", { name: /send invitation/i });
    await user.click(sendButton);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith("/api/workspaces/ws-1/invitations", {
        email: "new@t.co",
        role: "member",
      });
    });

    expect(mockToast).toHaveBeenCalledWith("Invitation sent.", { variant: "success" });
  }, 15_000);

  it("opens role change dialog for non-owner member via dropdown", async () => {
    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    const triggers = getDropdownTriggers();
    expect(triggers).toHaveLength(2);

    await user.click(triggers[0]);

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /change role/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("menuitem", { name: /change role/i }));

    await waitFor(() => {
      expect(screen.getByText("Change Role")).toBeInTheDocument();
    });

    expect(screen.getByText(/change the role of/i)).toBeInTheDocument();
  });

  it("submits role change via the dialog", async () => {
    mockPatch.mockResolvedValue({});

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    const triggers = getDropdownTriggers();
    await user.click(triggers[0]);

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /change role/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("menuitem", { name: /change role/i }));

    const roleSelect = await waitFor(() => {
      const el = document.getElementById("new-role");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });

    await user.selectOptions(roleSelect, "admin");

    const updateButton = await waitFor(() => screen.getByRole("button", { name: /update role/i }));
    await user.click(updateButton);

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith("/api/workspaces/ws-1/members/user-2", {
        role: "admin",
      });
    });

    expect(mockToast).toHaveBeenCalledWith("Role updated.", { variant: "success" });
  }, 15_000);

  it("shows Remove option in the member action dropdown", async () => {
    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    const triggers = getDropdownTriggers();
    await user.click(triggers[0]);

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /remove/i })).toBeInTheDocument();
    });
  });

  it("shows confirmation dialog when Remove is clicked and removes member on confirm", async () => {
    mockDelete.mockResolvedValue({});

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    const triggers = getDropdownTriggers();
    await user.click(triggers[0]);

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /remove/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("menuitem", { name: /remove/i }));

    await waitFor(() => {
      expect(screen.getByText("Remove Member")).toBeInTheDocument();
    });

    const confirmText =
      Array.from(document.querySelectorAll("dialog[open]")).find((d) =>
        d.textContent?.includes("Remove Member")
      )!.textContent ?? "";
    expect(confirmText).toContain("Bob");
    expect(confirmText).toContain("bob@test.com");

    const dialogs = document.querySelectorAll("dialog[open]");
    const confirmDialog = Array.from(dialogs).find((d) =>
      d.textContent?.includes("Remove Member")
    )!;
    expect(confirmDialog).not.toBeUndefined();

    const confirmButton = within(confirmDialog as HTMLElement).getByText("Remove", {
      selector: "button",
    });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("/api/workspaces/ws-1/members/user-2");
    });

    expect(mockToast).toHaveBeenCalledWith("Member removed.", { variant: "success" });
  }, 15_000);

  it("hides invite button and action dropdowns when user cannot manage workspace", async () => {
    mockViewerRole.value = "member";

    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: /invite member/i })).toBeNull();

    const triggers = getDropdownTriggers();
    expect(triggers).toHaveLength(0);
  });

  it("shows pending invitations when they exist", async () => {
    mockGet.mockImplementation((url: string): unknown => {
      if (url.includes("/invitations")) {
        return Promise.resolve({
          invitations: [
            {
              id: "inv-1",
              email: "pending@example.com",
              role: "member" as const,
              createdAt: "2025-04-01T00:00:00.000Z",
            },
          ],
        });
      }
      return Promise.resolve({});
    });

    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("pending@example.com")).toBeInTheDocument();
    });

    expect(screen.getByText("Pending Invitations")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /revoke/i })).toBeInTheDocument();
  });

  it("shows empty invitations state when no invitations exist", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("No pending invitations")).toBeInTheDocument();
    });

    expect(
      screen.getByText("Invite members to your workspace to start collaborating.")
    ).toBeInTheDocument();
  });

  it("does not show action dropdown for the owner member row", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument();
    });

    const triggers = getDropdownTriggers();
    expect(triggers).toHaveLength(2);
  });

  it("renders workspace breadcrumbs and settings header", async () => {
    const Wrapper = createWrapper();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Workspace Settings")).toBeInTheDocument();
    });

    expect(screen.getByText("Settings")).toBeInTheDocument();
    const membersTexts = screen.getAllByText("Members");
    expect(membersTexts.length).toBeGreaterThanOrEqual(2);
  });

  it("revokes an invitation when Revoke button is clicked", async () => {
    mockDelete.mockResolvedValue({});
    mockGet.mockImplementation((url: string): unknown => {
      if (url.includes("/invitations")) {
        return Promise.resolve({
          invitations: [
            {
              id: "inv-1",
              email: "pending@example.com",
              role: "member" as const,
              createdAt: "2025-04-01T00:00:00.000Z",
            },
          ],
        });
      }
      return Promise.resolve({});
    });

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("pending@example.com")).toBeInTheDocument();
    });

    const revokeButton = screen.getByRole("button", { name: /revoke/i });
    await user.click(revokeButton);

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("/api/workspaces/ws-1/invitations/inv-1");
    });

    expect(mockToast).toHaveBeenCalledWith("Invitation revoked.", { variant: "success" });
  });

  function mockPendingInvitation(linkResponse?: () => unknown) {
    mockGet.mockImplementation((url: string): unknown => {
      if (url.endsWith("/link")) {
        return linkResponse
          ? linkResponse()
          : Promise.resolve({ url: "https://cadence.test/invite/tok-123" });
      }
      if (url.includes("/invitations")) {
        return Promise.resolve({
          invitations: [
            {
              id: "inv-1",
              email: "pending@example.com",
              role: "member",
              createdAt: "2025-06-01T00:00:00.000Z",
            },
          ],
        });
      }
      return Promise.resolve({});
    });
  }

  async function renderAndClickCopy() {
    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("pending@example.com")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /copy invite link/i }));
    return user;
  }

  it("copies a pending invitation's link to the clipboard on demand", async () => {
    mockPendingInvitation();
    await renderAndClickCopy();

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith("/api/workspaces/ws-1/invitations/inv-1/link");
    });

    expect(await screen.findByText("Copied")).toBeInTheDocument();
    await expect(window.navigator.clipboard.readText()).resolves.toBe(
      "https://cadence.test/invite/tok-123"
    );
  });

  it("shows the link in a selectable field when the clipboard is unavailable", async () => {
    mockPendingInvitation();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("clipboard blocked"));

    await renderAndClickCopy();

    const fallback = await screen.findByLabelText("Invite link for pending@example.com");
    expect(fallback).toHaveValue("https://cadence.test/invite/tok-123");
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("reports a failure to fetch the invite link rather than copying nothing", async () => {
    mockPendingInvitation(() => Promise.reject(new Error("nope")));
    await renderAndClickCopy();

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith("Failed to get the invite link.", {
        variant: "error",
      });
    });
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("shows the server's reason when a removal is refused", async () => {
    mockDelete.mockRejectedValue(new ApiError(403, "Only the workspace owner can remove an admin"));

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Charlie")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Actions for Charlie"));
    await user.click(await screen.findByRole("menuitem", { name: /remove/i }));

    const confirmDialog = await waitFor(() => {
      const found = Array.from(document.querySelectorAll("dialog[open]")).find((d) =>
        d.textContent?.includes("Remove Member")
      );
      expect(found).not.toBeUndefined();
      return found as HTMLElement;
    });
    await user.click(within(confirmDialog).getByText("Remove", { selector: "button" }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith("Only the workspace owner can remove an admin", {
        variant: "error",
      });
    });
    expect(mockToast).not.toHaveBeenCalledWith("Failed to remove member.", expect.anything());
  }, 15_000);

  it("falls back to a generic message when the failure carries no server text", async () => {
    mockDelete.mockRejectedValue(new TypeError("Failed to fetch"));

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Actions for Bob"));
    await user.click(await screen.findByRole("menuitem", { name: /remove/i }));

    const confirmDialog = await waitFor(() => {
      const found = Array.from(document.querySelectorAll("dialog[open]")).find((d) =>
        d.textContent?.includes("Remove Member")
      );
      expect(found).not.toBeUndefined();
      return found as HTMLElement;
    });
    await user.click(within(confirmDialog).getByText("Remove", { selector: "button" }));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith("Failed to remove member.", {
        variant: "error",
      });
    });
  }, 15_000);

  it("offers an admin viewer Remove on a plain member, and nothing else", async () => {
    mockViewerRole.value = "admin";

    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    expect(getDropdownTriggers()).toHaveLength(1);
    expect(screen.queryByLabelText("Actions for Charlie")).toBeNull();
    expect(screen.queryByLabelText("Actions for Alice")).toBeNull();

    await user.click(screen.getByLabelText("Actions for Bob"));

    expect(await screen.findByRole("menuitem", { name: /remove/i })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /change role/i })).toBeNull();
  }, 15_000);

  it("keeps both actions for the owner on member and admin rows", async () => {
    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Charlie")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Actions for Charlie"));

    expect(await screen.findByRole("menuitem", { name: /change role/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /remove/i })).toBeInTheDocument();
  }, 15_000);

  it("offers the Admin role only to the owner", async () => {
    const Wrapper = createWrapper();
    const user = userEvent.setup();
    render(
      <Wrapper>
        <WorkspaceMembers />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText("Bob")).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText("Actions for Bob"));
    await user.click(await screen.findByRole("menuitem", { name: /change role/i }));

    const roleSelect = await waitFor(() => {
      const el = document.getElementById("new-role") as HTMLSelectElement | null;
      expect(el).not.toBeNull();
      return el!;
    });

    expect(Array.from(roleSelect.options).map((o) => o.value)).toEqual(["admin", "member"]);
  }, 15_000);
});
