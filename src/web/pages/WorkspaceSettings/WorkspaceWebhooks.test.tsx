import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/web/components/ui/ToastContext";
import { deliveryFixture, webhookFixture } from "@/web/components/webhooks/webhook-fixtures";
import { api, ApiError, OFFLINE_MESSAGE, OfflineError } from "@/web/lib/api/client";

import WorkspaceWebhooks from "./WorkspaceWebhooks";

vi.mock("@/web/lib/api/client", async () => ({
  ...(await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client")),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1" }, session: { id: "sess-1" } } }),
}));

const APOLLO = "11111111-1111-4111-8111-111111111111";
const GEMINI = "22222222-2222-4222-8222-222222222222";
const LIST_URL = "/api/workspaces/ws-1/webhooks";

const roster = vi.hoisted(() => ({
  role: "owner" as "owner" | "member" | null,
  error: null as string | null,
  projectsStatus: "ready" as "ready" | "failed",
  retryProjects: vi.fn(),
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: {
      id: "ws-1",
      name: "Acme",
      slug: "acme",
      policy: { allowMemberProjectCreation: true },
    },
    role: roster.role ?? undefined,
    members: [],
    projects: [
      { id: APOLLO, name: "Apollo", status: "active" },
      { id: GEMINI, name: "Gemini", status: "archived" },
    ],
    projectsStatus: roster.projectsStatus,
    retryProjects: roster.retryProjects,
    error: roster.error,
  }),
}));

const mockGet = vi.mocked(api.get);
const mockPost = vi.mocked(api.post);
const mockPatch = vi.mocked(api.patch);
const mockDelete = vi.mocked(api.delete);

const buildBot = webhookFixture({ projectId: APOLLO });
const auditLog = webhookFixture({
  id: "wh-2",
  name: "Audit log",
  events: ["workspace.member_joined"],
  active: false,
  consecutiveFailures: 3,
});

function serve(webhooks = [buildBot, auditLog], deliveries = [deliveryFixture()]) {
  mockGet.mockImplementation((path) => {
    if (path === LIST_URL) return Promise.resolve({ webhooks });
    const webhook = webhooks.find((w) => path === `${LIST_URL}/${w.id}`);
    return webhook
      ? Promise.resolve({ webhook, deliveries })
      : Promise.reject(new Error(`Unexpected GET ${path}`));
  });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={["/w/acme/settings/webhooks"]}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <WorkspaceWebhooks />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  return userEvent.setup({ delay: null });
}

async function openWebhook(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: `View ${name} details` }));
  await screen.findByRole("button", { name: "Send Test" });
}

beforeEach(() => {
  vi.resetAllMocks();
  roster.role = "owner";
  roster.error = null;
  roster.projectsStatus = "ready";
  serve();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("WorkspaceWebhooks list", () => {
  it("shows each webhook's project, event count and health", async () => {
    renderPage();

    const scoped = await screen.findByRole("button", { name: "View Build bot details" });
    expect(within(scoped).getByText("Apollo")).toBeInTheDocument();
    expect(within(scoped).getByText("2 events")).toBeInTheDocument();
    expect(within(scoped).getByText("Active")).toBeInTheDocument();

    const wide = screen.getByRole("button", { name: "View Audit log details" });
    expect(within(wide).getByText("1 event")).toBeInTheDocument();
    expect(within(wide).getByText("Disabled")).toBeInTheDocument();
    expect(within(wide).getByText("3 failures")).toBeInTheDocument();
  });

  it("invites an admin to create the first webhook", async () => {
    serve([]);
    renderPage();
    expect(await screen.findByText("No webhooks")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Webhook" })).toBeEnabled();
  });

  it("shows the server's reason when the list fails", async () => {
    mockGet.mockRejectedValue(new Error("Database is down"));
    renderPage();
    expect(await screen.findByText("Database is down")).toBeInTheDocument();
    expect(screen.queryByText("No webhooks")).not.toBeInTheDocument();
  });
});

describe("WorkspaceWebhooks permissions", () => {
  it("tells a member to ask an admin, without requesting the list or claiming it is empty", () => {
    roster.role = "member";
    renderPage();

    expect(screen.getByText(/Only workspace owners and admins/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create Webhook" })).not.toBeInTheDocument();
    expect(screen.queryByText("No webhooks")).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("waits for the role before requesting the list or judging the viewer", () => {
    roster.role = null;
    renderPage();

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText(/Only workspace owners and admins/)).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("shows why when the role cannot be loaded, instead of loading forever", () => {
    roster.role = null;
    roster.error = "Roster unavailable";
    renderPage();

    expect(screen.getByText("Roster unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("WorkspaceWebhooks create", () => {
  it("creates a webhook limited to an active project and shows its secret once", async () => {
    mockPost.mockResolvedValue({ webhook: { ...buildBot, secret: "whsec_new" } });
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: "Create Webhook" }));
    const dialog = await screen.findByRole("dialog");

    await user.type(within(dialog).getByLabelText("Name"), " Build bot ");
    await user.type(within(dialog).getByLabelText("URL"), "https://example.com/hook");
    await user.click(within(dialog).getByRole("checkbox", { name: "workspace.member_joined" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "task.created" }));
    expect(within(dialog).queryByRole("option", { name: "Gemini" })).not.toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("Project scope"), "Apollo");
    await user.click(within(dialog).getByRole("button", { name: "Create Webhook" }));

    expect(await within(dialog).findByText("Webhook Created")).toBeInTheDocument();
    expect(mockPost).toHaveBeenCalledWith(LIST_URL, {
      name: "Build bot",
      url: "https://example.com/hook",
      events: ["task.created"],
      projectId: APOLLO,
    });
    await user.click(within(dialog).getByRole("button", { name: "Show secret" }));
    expect(within(dialog).getByText("whsec_new")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create Webhook" }));
    expect(screen.queryByText("whsec_new")).not.toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByLabelText("Name")).toHaveValue("");
  });

  it("says the projects didn't load, and offers a retry, beside the project choice", async () => {
    roster.projectsStatus = "failed";
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: "Create Webhook" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("Projects didn’t load.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    expect(roster.retryProjects).toHaveBeenCalledOnce();
  });

  it("keeps the form open with the server's reason when creation is refused", async () => {
    mockPost.mockRejectedValue(new Error("Maximum of 20 webhooks per workspace exceeded"));
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: "Create Webhook" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Build bot");
    await user.type(within(dialog).getByLabelText("URL"), "https://example.com/hook");
    await user.click(within(dialog).getByRole("checkbox", { name: "task.created" }));
    await user.click(within(dialog).getByRole("button", { name: "Create Webhook" }));

    expect(await within(dialog).findByText(/Maximum of 20 webhooks/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Build bot");
  });
});

describe("WorkspaceWebhooks detail", () => {
  it("shows the webhook's scope, events and recent deliveries", async () => {
    const user = renderPage();
    await openWebhook(user, "Build bot");

    expect(screen.getByText("Scope")).toBeInTheDocument();
    expect(screen.getByText("task.updated")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "task.completed" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "1/5" })).toBeInTheDocument();
  });

  it("widens a project webhook to all projects", async () => {
    mockPatch.mockResolvedValue({ webhook: { ...buildBot, projectId: null } });
    const user = renderPage();
    await openWebhook(user, "Build bot");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Project scope"), "All projects");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mockPatch).toHaveBeenCalledWith(`${LIST_URL}/wh-1`, {
      name: "Build bot",
      url: "https://example.com/hook",
      events: ["task.created", "task.updated"],
      active: true,
      projectId: null,
    });
  });

  it("goes back to the list from the breadcrumb", async () => {
    const user = renderPage();
    await openWebhook(user, "Build bot");
    const breadcrumb = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(breadcrumb.queryByRole("link", { name: "Webhooks" })).not.toBeInTheDocument();
    await user.click(breadcrumb.getByRole("button", { name: "Webhooks" }));
    expect(await screen.findByRole("button", { name: "View Audit log details" })).toBeVisible();
    expect(breadcrumb.getByText("Webhooks")).toHaveAttribute("aria-current", "page");
  });

  it.each([
    { scope: "an archived project", projectId: GEMINI, shown: "Gemini (archived)" },
    {
      scope: "a project not in the list",
      projectId: "33333333-3333-4333-8333-333333333333",
      shown: "Specific project",
    },
  ])("names $scope in the picker and keeps it on save", async ({ projectId, shown }) => {
    const scoped = webhookFixture({ projectId });
    serve([scoped]);
    mockPatch.mockResolvedValue({ webhook: scoped });
    const user = renderPage();
    await openWebhook(user, "Build bot");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    const picker = within(dialog).getByLabelText("Project scope");
    expect(picker).toHaveDisplayValue(shown);

    await user.selectOptions(picker, "All projects");
    await user.selectOptions(picker, shown);
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect(mockPatch).toHaveBeenCalledWith(
      `${LIST_URL}/wh-1`,
      expect.objectContaining({ projectId })
    );
  });

  it("shows a regenerated secret until it is dismissed", async () => {
    mockPatch.mockResolvedValue({ webhook: { ...buildBot, secret: "whsec_rotated" } });
    const user = renderPage();
    await openWebhook(user, "Build bot");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Regenerate Secret" }));

    expect(await screen.findByText("Secret Regenerated")).toBeInTheDocument();
    expect(mockPatch).toHaveBeenCalledWith(`${LIST_URL}/wh-1`, { regenerateSecret: true });
    await user.click(screen.getByRole("button", { name: "Show secret" }));
    expect(screen.getByText("whsec_rotated")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("whsec_rotated")).not.toBeInTheDocument();
  });

  it("shows a test delivery's result only on the webhook it was sent to", async () => {
    mockPost.mockResolvedValue({
      delivery: { id: "d-9", success: false, statusCode: 503, response: "busy" },
    });
    mockDelete.mockResolvedValue(undefined);
    const user = renderPage();
    await openWebhook(user, "Build bot");
    await user.click(screen.getByRole("button", { name: "Send Test" }));
    expect(await screen.findByText("HTTP 503")).toBeInTheDocument();
    expect(mockPost).toHaveBeenCalledWith(`${LIST_URL}/wh-1/test`, {});

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await openWebhook(user, "Audit log");
    expect(mockDelete).toHaveBeenCalledWith(`${LIST_URL}/wh-1`);
    expect(screen.queryByText("HTTP 503")).not.toBeInTheDocument();
  });
});

describe("WorkspaceWebhooks delete", () => {
  it.each([
    [
      "the server refuses",
      new ApiError(403, "Insufficient permissions"),
      "Insufficient permissions",
    ],
    ["the server can't be reached", new OfflineError(), OFFLINE_MESSAGE],
    ["something else breaks", new TypeError("x is undefined"), "Failed to delete webhook."],
  ])("gives the reason inside the open dialog when %s", async (_, error, reason) => {
    mockDelete.mockRejectedValue(error);
    const user = renderPage();
    await openWebhook(user, "Build bot");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findAllByText(reason)).toHaveLength(1);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(reason);
    expect(within(dialog).queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
    expect(dialog).toHaveAttribute("open");

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });
});

describe("WorkspaceWebhooks offline", () => {
  it("disables every write and says why", async () => {
    const user = renderPage();
    await screen.findByRole("button", { name: "View Build bot details" });
    act(() => onlineManager.setOnline(false));
    const create = screen.getByRole("button", { name: "Create Webhook" });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute("title", "Needs a connection");

    act(() => onlineManager.setOnline(true));
    await openWebhook(user, "Build bot");
    act(() => onlineManager.setOnline(false));
    for (const name of ["Edit", "Send Test", "Delete"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("says the list is unavailable when it was never loaded", async () => {
    onlineManager.setOnline(false);
    renderPage();
    expect(await screen.findByText(/This webhook list/)).toBeInTheDocument();
    expect(screen.queryByText("No webhooks")).not.toBeInTheDocument();
  });
});
