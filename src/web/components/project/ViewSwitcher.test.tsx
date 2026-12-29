import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type { SavedView } from "@/shared/types/api";

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Test Workspace", slug: "test" },
    members: [],
    projects: [],
    refetchProjects: vi.fn(),
    refetch: vi.fn(),
    loading: false,
    error: null,
  }),
}));

const mockToast = vi.fn();

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: mockToast, dismiss: vi.fn(), dismissAll: vi.fn() }),
}));

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: Object.assign(vi.fn(), {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock("@/web/lib/offline/send-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/web/lib/offline/send-write")>();
  return { ...actual, sendWrites: vi.fn(actual.sendWrites) };
});

import { api, ApiError } from "@/web/lib/api/client";
import { sendWrites } from "@/web/lib/offline/send-write";

const mockGet = api.get as Mock<(path: string) => Promise<unknown>>;
const mockPost = api.post as Mock<(path: string, body: unknown) => Promise<unknown>>;
const mockPatch = api.patch as Mock<(path: string, body: unknown) => Promise<unknown>>;
const mockDelete = api.delete as Mock<(path: string) => Promise<unknown>>;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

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

const { SaveViewButton, ViewSwitcher } = await import("./ViewSwitcher");

function heldAnswer() {
  let resolve!: (reply: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

let viewsDb: SavedView[] = [];

function makeView(overrides: Partial<SavedView> & { id: string; name: string }): SavedView {
  return {
    projectId: "proj-1",
    creatorId: "user-1",
    state: { tab: "board", params: {} },
    position: "a0",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function installDbBackedApi() {
  mockGet.mockImplementation(() => Promise.resolve({ views: [...viewsDb] }));

  mockPost.mockImplementation((_path: string, body: unknown) => {
    const input = body as { id: string; name: string; state: SavedView["state"] };
    const view = makeView({ id: input.id, name: input.name, state: input.state });
    viewsDb = [...viewsDb, view];
    return Promise.resolve({ view });
  });

  mockPatch.mockImplementation((path: string, body: unknown) => {
    const id = path.split("/").pop();
    viewsDb = viewsDb.map((v) => (v.id === id ? { ...v, ...(body as object) } : v));
    const view = viewsDb.find((v) => v.id === id);
    return Promise.resolve({ view });
  });

  mockDelete.mockImplementation((path: string) => {
    const id = path.split("/").pop();
    viewsDb = viewsDb.filter((v) => v.id !== id);
    return Promise.resolve({ ok: true, deletedId: id });
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderSwitcher(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ViewSwitcher projectId="proj-1" />
        <SaveViewButton projectId="proj-1" />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  viewsDb = [];
  installDbBackedApi();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ViewSwitcher", () => {
  it("renders nothing with no saved views and no capturable state", async () => {
    renderSwitcher("/w/test/projects/proj-1/board");

    await waitFor(() => {
      expect(mockGet.mock.calls.map(([path]) => path)).toEqual(["/api/projects/proj-1/views"]);
    });

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("Views")).not.toBeInTheDocument();
    expect(screen.queryByText("Save view")).not.toBeInTheDocument();
  });

  it("saves the first view inline: POSTs captured state and navigates to the new view URL", async () => {
    const viewId = "00000000-0000-4000-8000-000000000001";
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(viewId);
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board?assignee=u1,none&priority=high");

    const saveButton = await screen.findByRole("button", { name: /save view/i });
    expect(screen.queryByText("Views")).not.toBeInTheDocument();

    await user.click(saveButton);

    const input = screen.getByLabelText("View name");
    expect(input).toHaveFocus();

    await user.type(input, "Mine{Enter}");

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith("/api/projects/proj-1/views", {
        id: viewId,
        name: "Mine",
        state: {
          tab: "board",
          params: { assignee: "u1,none", priority: "high" },
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        `/w/test/projects/proj-1/board?assignee=u1%2Cnone&priority=high&view=${viewId}`
      );
    });
  });

  it("applies a view: navigates to the stored tab with the serialized params plus view id", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "list", params: { priority: "high,urgent" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board");

    const pill = await screen.findByRole("button", { name: /views/i });
    await user.click(pill);

    const row = await screen.findByRole("menuitemradio", { name: "High priority" });
    expect(row).toHaveAttribute("aria-checked", "false");

    await user.click(row);

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/w/test/projects/proj-1/list?priority=high%2Curgent&view=v-1"
    );
  });

  it("clears the active view back to default: drops view + filters, keeps the open task and tab", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "list", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/list?priority=high&view=v-1&task=t-9");

    const pill = await screen.findByRole("button", { name: /high priority/i });
    await user.click(pill);

    await user.click(await screen.findByRole("menuitem", { name: /clear view/i }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/w/test/projects/proj-1/list?task=t-9"
    );
    expect(screen.getByText("Views")).toBeInTheDocument();
  });

  it("does not offer Clear view when no saved view is active", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board?priority=high");

    await user.click(await screen.findByRole("button", { name: /views/i }));
    expect(screen.queryByRole("menuitem", { name: /clear view/i })).not.toBeInTheDocument();
  });

  it("shows the muted Edited suffix when the URL diverges, and Update PATCHes the current state", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board?priority=high,urgent&view=v-1");

    const pill = await screen.findByRole("button", { name: /high priority/i });
    expect(pill).toHaveTextContent("Edited");

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /update/i }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith("/api/projects/proj-1/views/v-1", {
        state: { tab: "board", params: { priority: "high,urgent" } },
      });
    });

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/w/test/projects/proj-1/board?priority=high,urgent&view=v-1"
    );
  });

  it("does not show Edited when the URL only reorders a multi-value param", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high,urgent" } },
      }),
    ];
    renderSwitcher("/w/test/projects/proj-1/board?priority=urgent,high&view=v-1");

    const pill = await screen.findByRole("button", { name: /high priority/i });
    expect(pill).not.toHaveTextContent("Edited");
  });

  it("renames a view inline via the hover-revealed pencil (PATCHes only the name)", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board");

    await user.click(await screen.findByRole("button", { name: /views/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename view High priority" }));

    const input = screen.getByLabelText("New name for High priority");
    expect(input).toHaveValue("High priority");
    expect(input).toHaveFocus();

    await user.clear(input);
    await user.type(input, "Urgent stuff{Enter}");

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith("/api/projects/proj-1/views/v-1", {
        name: "Urgent stuff",
      });
    });

    await screen.findByRole("menuitemradio", { name: "Urgent stuff" });
    expect(screen.queryByLabelText("New name for High priority")).not.toBeInTheDocument();
  });

  it("cancels a rename on Escape without closing the menu (the plan's flagged risk)", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board");

    await user.click(await screen.findByRole("button", { name: /views/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename view High priority" }));
    expect(screen.getByLabelText("New name for High priority")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByLabelText("New name for High priority")).not.toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "High priority" })).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it("deletes the ACTIVE view and degrades the pill to Views (dangling view param ignored)", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
      makeView({ id: "v-2", name: "Bugs", state: { tab: "board", params: { label: "l-bug" } } }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board?priority=high&view=v-1");

    const pill = await screen.findByRole("button", { name: /high priority/i });
    await user.click(pill);

    await user.click(await screen.findByRole("menuitem", { name: "Delete view High priority" }));

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("/api/projects/proj-1/views/v-1");
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("menuitemradio", { name: "High priority" })
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("menuitemradio", { name: "Bugs" })).toBeInTheDocument();
    expect(screen.getByText("Views")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("view=v-1");
  });

  it("silently ignores an unresolvable view id in the URL (shared-link recipient)", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    renderSwitcher("/w/test/projects/proj-1/board?priority=high&view=v-someone-elses");

    const pill = await screen.findByRole("button", { name: /views/i });
    expect(pill).not.toHaveTextContent("High priority");
    expect(pill).not.toHaveTextContent("Edited");
  });

  it("applies a view saved on an unknown tab (future client) to the board tab", async () => {
    viewsDb = [
      makeView({
        id: "v-cal",
        name: "Calendar view",
        state: { tab: "calendar", params: { priority: "low" } },
      }),
    ];
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/list");

    await user.click(await screen.findByRole("button", { name: /views/i }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Calendar view" }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/w/test/projects/proj-1/board?priority=low&view=v-cal"
    );
  });

  it("shows the duplicate-name error inline on 409 and keeps the input for correction", async () => {
    const user = userEvent.setup();
    mockPost.mockRejectedValue(new ApiError(409, "A view with this name already exists"));
    renderSwitcher("/w/test/projects/proj-1/board?priority=high");

    await user.click(await screen.findByRole("button", { name: /save view/i }));
    await user.type(screen.getByLabelText("View name"), "Dup{Enter}");

    expect(await screen.findByText("You already have a view with this name")).toBeInTheDocument();
    expect(screen.getByLabelText("View name")).toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/w/test/projects/proj-1/board?priority=high"
    );
  });

  it("surfaces the saved-views cap (400) through a toast with the server message", async () => {
    viewsDb = [
      makeView({
        id: "v-1",
        name: "High priority",
        state: { tab: "board", params: { priority: "high" } },
      }),
    ];
    const user = userEvent.setup();
    mockPost.mockRejectedValue(new ApiError(400, "Saved view limit reached (20)"));
    renderSwitcher("/w/test/projects/proj-1/board?priority=urgent");

    await user.click(await screen.findByRole("button", { name: /views/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Save current as view" }));
    await user.type(screen.getByLabelText("View name"), "One too many{Enter}");

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith("Saved view limit reached (20)", {
        variant: "error",
      });
    });
  });

  it("keeps the first view's form open through a slow refusal, with the name and the reason", async () => {
    const user = userEvent.setup();
    const answer = heldAnswer();
    mockPost.mockReturnValue(answer.promise);
    renderSwitcher("/w/test/projects/proj-1/board?priority=high");

    await user.click(await screen.findByRole("button", { name: /save view/i }));
    await user.type(screen.getByLabelText("View name"), "Dup{Enter}");
    expect(await screen.findByRole("button", { name: "Views" })).toBeInTheDocument();
    expect(screen.getByLabelText("View name")).toBeDisabled();

    answer.reject(new ApiError(409, "A view with this name already exists"));

    expect(await screen.findByText("You already have a view with this name")).toBeInTheDocument();
    expect(screen.getByLabelText("View name")).toHaveValue("Dup");
    expect(screen.getByLabelText("View name")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Views" })).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("opens a new view that is stored for later", async () => {
    const viewId = "00000000-0000-4000-8000-000000000002";
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(viewId);
    vi.mocked(sendWrites).mockReturnValueOnce([Promise.resolve({ status: "queued" })]);
    const user = userEvent.setup();
    renderSwitcher("/w/test/projects/proj-1/board?priority=high");

    await user.click(await screen.findByRole("button", { name: /save view/i }));
    await user.type(screen.getByLabelText("View name"), "Mine{Enter}");

    expect(await screen.findByRole("button", { name: "Mine" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(`priority=high&view=${viewId}`);
    expect(screen.queryByLabelText("View name")).not.toBeInTheDocument();
  });

  describe("refused changes to a view", () => {
    beforeEach(() => {
      viewsDb = [
        makeView({
          id: "v-1",
          name: "High priority",
          state: { tab: "board", params: { priority: "high" } },
        }),
        makeView({ id: "v-2", name: "Bugs", position: "a1" }),
      ];
    });

    it("shows a taken name under the rename input and keeps what was typed", async () => {
      mockPatch.mockRejectedValue(new ApiError(409, "A view with this name already exists"));
      const user = userEvent.setup();
      renderSwitcher("/w/test/projects/proj-1/board");
      await user.click(await screen.findByRole("button", { name: /views/i }));
      await user.click(await screen.findByRole("menuitem", { name: "Rename view High priority" }));
      const input = screen.getByLabelText("New name for High priority");
      await user.clear(input);
      await user.type(input, "Bugs{Enter}");

      expect(await screen.findByText("You already have a view with this name")).toBeInTheDocument();
      expect(screen.getByLabelText("New name for High priority")).toHaveValue("Bugs");
      expect(mockToast).not.toHaveBeenCalled();
    });

    it("marks the view edited again when its update is refused, and says why once", async () => {
      mockPatch.mockRejectedValue(new ApiError(403, "Not your view"));
      const user = userEvent.setup();
      renderSwitcher("/w/test/projects/proj-1/board?priority=urgent&view=v-1");
      await user.click(await screen.findByRole("button", { name: /high priority/i }));
      await user.click(await screen.findByRole("menuitem", { name: /update/i }));

      await waitFor(() =>
        expect(mockToast.mock.calls).toEqual([["Not your view", { variant: "error" }]])
      );
      expect(await screen.findByRole("button", { name: /high priority/i })).toHaveTextContent(
        "Edited"
      );
    });

    it("puts a deleted view back in its place, and says why once", async () => {
      mockDelete.mockRejectedValue(new TypeError("Failed to fetch"));
      const user = userEvent.setup();
      renderSwitcher("/w/test/projects/proj-1/board");
      await user.click(await screen.findByRole("button", { name: /views/i }));
      await user.click(await screen.findByRole("menuitem", { name: "Delete view High priority" }));

      await waitFor(() =>
        expect(mockToast.mock.calls).toEqual([["Failed to delete view.", { variant: "error" }]])
      );
      expect(screen.getAllByRole("menuitemradio").map((row) => row.textContent)).toEqual([
        "High priority",
        "Bugs",
      ]);
    });
  });
});
