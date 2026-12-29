import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { MAX_IMPORT_FILE_BYTES } from "@/shared/schemas/workspace-export";
import type { ImportPreview, ImportResult } from "@/shared/schemas/workspace-import";

vi.mock("@/web/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/web/lib/api/client")>();
  return { ...actual, api: Object.assign(vi.fn(), { get: vi.fn(), post: vi.fn() }) };
});

import { api, ApiError } from "@/web/lib/api/client";

const mockPost = api.post as Mock<(path: string, body: unknown) => Promise<unknown>>;

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: {
      id: "ws-1",
      name: "Test Workspace",
      slug: "test-workspace",
      description: "A test workspace",
      theme: "default",
    },
    members: [],
    projects: [],
    refetch: vi.fn(),
    refetchProjects: vi.fn(),
    loading: false,
    error: null,
  }),
}));

let mockCanManage = true;

vi.mock("@/web/hooks/use-permissions", () => ({
  useWorkspacePermissions: () => ({
    workspaceRole: mockCanManage ? "owner" : "member",
    isWorkspaceOwner: mockCanManage,
    isWorkspaceAdmin: mockCanManage,
    canManageWorkspace: mockCanManage,
    canDeleteWorkspace: mockCanManage,
    isResolved: true,
  }),
}));

const { default: WorkspaceData } = await import("./WorkspaceData");

const previewFixture: ImportPreview = {
  dryRun: true,
  sourceFormat: "trello",
  counts: { projects: 2, taskGroups: 5, tasks: 42, labels: 6, subtasks: 10, comments: 3 },
  unmatchedUsers: [{ email: "ghost@example.com", name: "Ghost User", taskCount: 7 }],
  skipped: { webhooks: 0, teams: 0, invitations: 0, attachments: 4, activity: 0, closedItems: 9 },
  warnings: ["2 recurrence parents were not found in the file and were cleared."],
};

const resultFixture: ImportResult = {
  dryRun: false,
  sourceFormat: "trello",
  counts: { projects: 1, taskGroups: 3, tasks: 20, labels: 6, subtasks: 5, comments: 3 },
  unmatchedUsers: [{ email: "ghost@example.com", name: "Ghost User", taskCount: 7 }],
  skipped: { webhooks: 0, teams: 0, invitations: 0, attachments: 4, activity: 0, closedItems: 9 },
  warnings: [],
  failedProjects: [{ name: "Roadmap", error: "UNIQUE constraint failed: task_group.position" }],
};

function jsonFile(name = "export.json", content = "{}"): File {
  return new File([content], name, { type: "application/json" });
}

function oversizeFile(): File {
  const file = jsonFile("huge.json");
  Object.defineProperty(file, "size", { value: MAX_IMPORT_FILE_BYTES + 1 });
  return file;
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={["/w/test-workspace/settings/data"]}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  const user = userEvent.setup();
  render(
    <Wrapper>
      <WorkspaceData />
    </Wrapper>
  );
  return { user };
}

function selectFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  fireEvent.change(input!, { target: { files: [file] } });
}

function rowFor(label: string): HTMLElement {
  const row = screen.getByText(label).closest("li");
  expect(row).not.toBeNull();
  return row!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCanManage = true;
  mockPost.mockResolvedValue(previewFixture);
});

describe("WorkspaceData", () => {
  it("renders the settings chrome with the Data tab active", () => {
    renderPage();

    expect(screen.getByText("Workspace Settings")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Data" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Export" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Import" })).toBeInTheDocument();
  });

  it("downloads the workspace, with its activity only when asked", async () => {
    const downloaded = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloaded(this.getAttribute("href"));
    });
    const { user } = renderPage();
    const download = screen.getByRole("button", { name: "Download workspace (JSON)" });

    await user.click(download);
    await waitFor(() => expect(downloaded).toHaveBeenLastCalledWith("/api/workspaces/ws-1/export"));
    await user.click(screen.getByLabelText("Include activity history"));
    await user.click(download);
    await waitFor(() =>
      expect(downloaded).toHaveBeenLastCalledWith(
        "/api/workspaces/ws-1/export?includeActivity=true"
      )
    );
    click.mockRestore();
  });

  it("states the honest attachment and CSV-pointer notes", () => {
    renderPage();

    expect(
      screen.getByText(/Attachments are referenced by URL in the export manifest/)
    ).toBeInTheDocument();
    expect(screen.getByText(/Export tasks as CSV from each project/)).toBeInTheDocument();
  });

  it("POSTs the file as FormData to the dryRun endpoint and renders the preview", async () => {
    renderPage();
    const file = jsonFile();

    selectFile(file);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledTimes(1);
    });
    const [path, body] = mockPost.mock.calls[0];
    expect(path).toBe("/api/workspaces/ws-1/import?dryRun=true");
    expect(body).toBeInstanceOf(FormData);
    if (body instanceof FormData) {
      expect(body.get("file")).toBe(file);
    }

    expect(await screen.findByText("Trello")).toBeInTheDocument();
    expect(screen.getByText("export.json")).toBeInTheDocument();

    expect(rowFor("Projects")).toHaveTextContent("2");
    expect(rowFor("Task groups")).toHaveTextContent("5");
    expect(rowFor("Tasks")).toHaveTextContent("42");
    expect(rowFor("Labels")).toHaveTextContent("6");
    expect(rowFor("Subtasks")).toHaveTextContent("10");
    expect(rowFor("Comments")).toHaveTextContent("3");

    expect(screen.getByText(/Ghost User/)).toBeInTheDocument();
    expect(screen.getByText(/ghost@example\.com/)).toBeInTheDocument();
    expect(screen.getByText("7 tasks")).toBeInTheDocument();

    expect(rowFor("Attachments")).toHaveTextContent("4");
    expect(rowFor("Archived (closed) items")).toHaveTextContent("9");
    expect(screen.queryByText("Invitations")).not.toBeInTheDocument();

    expect(
      screen.getByText("2 recurrence parents were not found in the file and were cleared.")
    ).toBeInTheDocument();
  });

  it("disables the confirm button until a preview succeeds", () => {
    renderPage();

    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("re-POSTs the same File without dryRun on confirm and renders the report", async () => {
    mockPost.mockImplementation((path) =>
      path.includes("dryRun=true")
        ? Promise.resolve(previewFixture)
        : Promise.resolve(resultFixture)
    );
    const { user } = renderPage();
    const file = jsonFile();

    selectFile(file);
    const confirm = await screen.findByRole("button", { name: "Import 2 projects" });
    expect(confirm).toBeEnabled();

    await user.click(confirm);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledTimes(2);
    });
    const [commitPath, commitBody] = mockPost.mock.calls[1];
    expect(commitPath).toBe("/api/workspaces/ws-1/import");
    expect(commitBody).toBeInstanceOf(FormData);
    if (commitBody instanceof FormData) {
      expect(commitBody.get("file")).toBe(file);
    }

    expect(
      await screen.findByText("Imported 1 project; 1 failed and was rolled back.")
    ).toBeInTheDocument();
    expect(rowFor("Tasks")).toHaveTextContent("20");
    expect(screen.getByText("Roadmap")).toBeInTheDocument();
    expect(screen.getByText("UNIQUE constraint failed: task_group.position")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import another file" }));
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("rejects an oversize file client-side without POSTing", async () => {
    renderPage();

    selectFile(oversizeFile());

    expect(
      await screen.findByText("File is too large — the limit is 20.0 MB.")
    ).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON file client-side without POSTing", async () => {
    renderPage();

    selectFile(new File(["hi"], "notes.txt", { type: "text/plain" }));

    expect(
      await screen.findByText("That doesn't look like a .json export file.")
    ).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("shows the server's message in an alert on a 400 response", async () => {
    mockPost.mockRejectedValue(
      new ApiError(400, "Invalid file: projects[0].name must not be empty")
    );
    renderPage();

    selectFile(jsonFile());

    expect(
      await screen.findByText("Invalid file: projects[0].name must not be empty")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });

  it("shows a friendly size message on a 413 response", async () => {
    mockPost.mockRejectedValue(new ApiError(413, "Payload Too Large"));
    renderPage();

    selectFile(jsonFile());

    expect(
      await screen.findByText("That file is too large to import — the limit is 20.0 MB.")
    ).toBeInTheDocument();
  });

  it("renders both cards read-only with an explanation for non-admins", () => {
    mockCanManage = false;
    renderPage();

    expect(
      screen.getByText(/Only workspace owners and admins can export or import/)
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("link", { name: "Download workspace (JSON)" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download workspace (JSON)" })).toBeDisabled();
    expect(screen.getByLabelText("Include activity history")).toBeDisabled();

    expect(
      screen.getByText("Importing data requires the owner or admin role in this workspace.")
    ).toBeInTheDocument();
    expect(document.querySelector<HTMLInputElement>('input[type="file"]')).toBeDisabled();
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });
});
