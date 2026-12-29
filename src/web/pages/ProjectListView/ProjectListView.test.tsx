import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectMember, Task, TaskGroup } from "@/shared/types/api";
import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { projectMembersQuery } from "@/web/lib/queries";
import { projectMemberFixture, taskFixture, taskGroupFixture } from "@/web/test-fixtures";

const mockUseProject = vi.fn();
const selfRole = vi.hoisted(() => ({ workspace: "owner" }));
let roster: ProjectMember[] = [];
let queryClient: QueryClient;

vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: (): unknown => mockUseProject(),
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: {
      id: "ws-1",
      name: "Test Workspace",
      slug: "test",
      policy: DEFAULT_WORKSPACE_POLICY,
    },
    role: selfRole.workspace,
    members: [
      {
        id: "member-1",
        userId: "user-1",
        role: selfRole.workspace,
        user: { name: "Alice Smith", image: null },
      },
      {
        id: "member-2",
        userId: "user-2",
        role: "member",
        user: { name: "Bob Jones", image: null },
      },
    ],
    refetch: vi.fn(),
  }),
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1" } } }),
}));

vi.mock("@/web/lib/api/client", () => ({
  api: Object.assign(vi.fn(), {
    get: vi.fn(() => new Promise(() => {})),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.IntersectionObserver =
  IntersectionObserverStub as unknown as typeof IntersectionObserver;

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

const { default: ProjectListView } = await import("./ProjectListView");

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return taskFixture({
    taskGroupId: "group-1",
    position: "000001",
    ...overrides,
  });
}

function makeTaskGroup(overrides: Partial<TaskGroup> & { id: string; name: string }): TaskGroup {
  return taskGroupFixture({ position: "000001", ...overrides });
}

function setupProjectMock(
  tasks: Task[],
  taskGroups: TaskGroup[] = [makeTaskGroup({ id: "group-1", name: "To Do" })],
  members: ProjectMember[] = []
) {
  roster = members;
  mockUseProject.mockReturnValue({
    project: { id: "proj-1", name: "Test Project", status: "active", workspaceId: "ws-1" },
    members,
    taskGroups,
    tasks,
    refetchTasks: vi.fn(),
    refetchTaskGroups: vi.fn(),
    refetch: vi.fn(),
    updateProject: vi.fn(),
    updateTask: vi.fn(),
    updateTaskGroup: vi.fn(),
    removeTaskGroup: vi.fn(),
    addTaskGroup: vi.fn(),
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function getSearchParams(): URLSearchParams {
  const search = screen.getByTestId("location-search").textContent ?? "";
  return new URLSearchParams(search);
}

function loadRoster() {
  queryClient.setQueryData(projectMembersQuery("proj-1").queryKey, { members: roster });
}

function createWrapper(url: string) {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (roster.length > 0) loadRoster();
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={queryClient}>
          {children}
          <LocationProbe />
        </QueryClientProvider>
      </MemoryRouter>
    );
  };
}

function setSearchValue(value: string) {
  const searchInput = screen.getByRole("searchbox");
  fireEvent.change(searchInput, { target: { value } });
}

function renderComponent(url = "/") {
  const Wrapper = createWrapper(url);
  return render(
    <Wrapper>
      <ProjectListView />
    </Wrapper>
  );
}

beforeEach(() => {
  selfRole.workspace = "owner";
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProjectListView", () => {
  describe("renders DataTable with task columns", () => {
    it("displays column headers for Title, Group, Assigned to, Priority, Status, Due Date", () => {
      setupProjectMock([makeTask({ id: "t-1", title: "First task" })]);
      renderComponent();

      expect(screen.getByText("Title")).toBeInTheDocument();
      expect(screen.getByText("Group")).toBeInTheDocument();
      expect(screen.getByText("Assigned to")).toBeInTheDocument();
      expect(screen.getByText("Priority")).toBeInTheDocument();
      expect(screen.getByText("Status")).toBeInTheDocument();
      expect(screen.getByText("Due Date")).toBeInTheDocument();
    });

    it("renders task title, priority badge, group badge, and due date", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Design mockups",
          priority: "high",
          taskGroupId: "group-1",
          dueDate: "2026-04-15T00:00:00.000Z",
        }),
      ];
      const groups = [makeTaskGroup({ id: "group-1", name: "In Progress" })];
      setupProjectMock(tasks, groups);
      renderComponent();

      expect(screen.getByText("Design mockups")).toBeInTheDocument();
      expect(screen.getByText("High")).toBeInTheDocument();
      expect(screen.getByText("In Progress")).toBeInTheDocument();
      const dateCell = screen.getByText(new Date(2026, 3, 15).toLocaleDateString());
      expect(dateCell).toBeInTheDocument();
    });

    it("renders multiple tasks as table rows", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Task Alpha", position: "000001" }),
        makeTask({ id: "t-2", title: "Task Beta", position: "000002" }),
        makeTask({ id: "t-3", title: "Task Gamma", position: "000003" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Task Alpha")).toBeInTheDocument();
      expect(screen.getByText("Task Beta")).toBeInTheDocument();
      expect(screen.getByText("Task Gamma")).toBeInTheDocument();
    });

    it("shows assignee name and avatar when task has an assignee", () => {
      const tasks = [makeTask({ id: "t-1", title: "Assigned task", assigneeId: "user-1" })];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Alice Smith")).toBeInTheDocument();
    });

    it('shows "Unassigned" when task has no assignee', () => {
      const tasks = [makeTask({ id: "t-1", title: "No assignee task", assigneeId: null })];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Unassigned")).toBeInTheDocument();
    });

    it("shows dash when task has no group", () => {
      const tasks = [makeTask({ id: "t-1", title: "No group task", taskGroupId: "nonexistent" })];
      setupProjectMock(tasks, []);
      renderComponent();

      const dashes = screen.getAllByText("-");
      expect(dashes.length).toBeGreaterThanOrEqual(1);
      const groupDash = dashes.find((el) => el.classList.contains("text-fg-muted"));
      expect(groupDash).toBeDefined();
    });

    it("shows dash for due date when task has no due date", () => {
      const tasks = [makeTask({ id: "t-1", title: "No due date task", dueDate: null })];
      setupProjectMock(tasks);
      renderComponent();

      const dashes = screen.getAllByText("-");
      expect(dashes.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("empty state", () => {
    it('shows "No tasks yet" empty state when project has zero tasks', () => {
      setupProjectMock([]);
      renderComponent();

      expect(screen.getByText("No tasks yet")).toBeInTheDocument();
      expect(screen.getByText("Create your first task to get started.")).toBeInTheDocument();
    });

    it('shows "No matching tasks" when search yields no results', () => {
      const tasks = [makeTask({ id: "t-1", title: "Build feature" })];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Build feature")).toBeInTheDocument();

      setSearchValue("zzzzz nonexistent");

      expect(screen.getByText("No matching tasks")).toBeInTheDocument();
      expect(screen.getByText("Try adjusting your search query.")).toBeInTheDocument();
    });
  });

  describe("search filtering", () => {
    it("filters tasks by title when search value changes", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Design mockups", position: "000001" }),
        makeTask({ id: "t-2", title: "Implement API", position: "000002" }),
        makeTask({ id: "t-3", title: "Write tests", position: "000003" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Design mockups")).toBeInTheDocument();
      expect(screen.getByText("Implement API")).toBeInTheDocument();
      expect(screen.getByText("Write tests")).toBeInTheDocument();

      setSearchValue("Design");

      expect(screen.getByText("Design mockups")).toBeInTheDocument();
      expect(screen.queryByText("Implement API")).not.toBeInTheDocument();
      expect(screen.queryByText("Write tests")).not.toBeInTheDocument();
    });

    it("filters tasks by assignee name", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Task for Alice", assigneeId: "user-1", position: "000001" }),
        makeTask({ id: "t-2", title: "Task for Bob", assigneeId: "user-2", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      setSearchValue("Bob");

      expect(screen.queryByText("Task for Alice")).not.toBeInTheDocument();
      expect(screen.getByText("Task for Bob")).toBeInTheDocument();
    });

    it("filters tasks by group name", () => {
      const groups = [
        makeTaskGroup({ id: "g-1", name: "Backlog", position: "000001" }),
        makeTaskGroup({ id: "g-2", name: "Sprint", position: "000002" }),
      ];
      const tasks = [
        makeTask({ id: "t-1", title: "Backlog item", taskGroupId: "g-1", position: "000001" }),
        makeTask({ id: "t-2", title: "Sprint item", taskGroupId: "g-2", position: "000002" }),
      ];
      setupProjectMock(tasks, groups);
      renderComponent();

      setSearchValue("Sprint");

      expect(screen.queryByText("Backlog item")).not.toBeInTheDocument();
      expect(screen.getByText("Sprint item")).toBeInTheDocument();
    });

    it("search is case-insensitive", () => {
      const tasks = [makeTask({ id: "t-1", title: "Important Task" })];
      setupProjectMock(tasks);
      renderComponent();

      setSearchValue("important");

      expect(screen.getByText("Important Task")).toBeInTheDocument();
    });

    it("shows all tasks again when search is cleared", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Alpha task", position: "000001" }),
        makeTask({ id: "t-2", title: "Beta task", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      setSearchValue("Alpha");
      expect(screen.queryByText("Beta task")).not.toBeInTheDocument();

      setSearchValue("");

      expect(screen.getByText("Alpha task")).toBeInTheDocument();
      expect(screen.getByText("Beta task")).toBeInTheDocument();
    });
  });

  describe("bulk selection and action bar", () => {
    it("shows bulk action bar with selection count when tasks are selected via checkbox", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Task One", position: "000001" }),
        makeTask({ id: "t-2", title: "Task Two", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      const checkbox1 = screen.getByRole("checkbox", { name: "Select row t-1" });
      await user.click(checkbox1);

      await waitFor(() => {
        expect(screen.getByText("1 selected")).toBeInTheDocument();
      });

      const toolbar = screen.getByRole("toolbar", { name: "Bulk actions" });
      expect(toolbar).toBeInTheDocument();
    });

    it("updates selected count when multiple tasks are selected", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Task One", position: "000001" }),
        makeTask({ id: "t-2", title: "Task Two", position: "000002" }),
        makeTask({ id: "t-3", title: "Task Three", position: "000003" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      const checkbox1 = screen.getByRole("checkbox", { name: "Select row t-1" });
      const checkbox2 = screen.getByRole("checkbox", { name: "Select row t-2" });

      await user.click(checkbox1);
      await user.click(checkbox2);

      await waitFor(() => {
        expect(screen.getByText("2 selected")).toBeInTheDocument();
      });
    });

    it("hides bulk action bar when selection is cleared", async () => {
      const user = userEvent.setup();
      const tasks = [makeTask({ id: "t-1", title: "Task One" })];
      setupProjectMock(tasks);
      renderComponent();

      const checkbox = screen.getByRole("checkbox", { name: "Select row t-1" });

      await user.click(checkbox);
      await waitFor(() => {
        expect(screen.getByText("1 selected")).toBeInTheDocument();
      });

      await user.click(checkbox);
      await waitFor(() => {
        expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
      });
    });

    it("select-all checkbox selects all visible tasks", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Task One", position: "000001" }),
        makeTask({ id: "t-2", title: "Task Two", position: "000002" }),
        makeTask({ id: "t-3", title: "Task Three", position: "000003" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      const selectAll = screen.getByRole("checkbox", { name: "Select all rows" });
      await user.click(selectAll);

      await waitFor(() => {
        expect(screen.getByText("3 selected")).toBeInTheDocument();
      });
    });
  });

  describe("status indicators", () => {
    it('shows "Done" status with success styling for completed tasks', () => {
      const tasks = [makeTask({ id: "t-1", title: "Completed task", completed: true })];
      setupProjectMock(tasks);
      renderComponent();

      const doneStatus = screen.getByText("Done");
      expect(doneStatus).toBeInTheDocument();
      const statusSpan = doneStatus.closest("span");
      expect(statusSpan).toHaveClass("text-status-success");
    });

    it('shows "Active" status with muted styling for incomplete tasks', () => {
      const tasks = [makeTask({ id: "t-1", title: "Active task", completed: false })];
      setupProjectMock(tasks);
      renderComponent();

      const activeStatus = screen.getByText("Active");
      expect(activeStatus).toBeInTheDocument();
      const statusSpan = activeStatus.closest("span");
      expect(statusSpan).toHaveClass("text-fg-muted");
    });

    it("renders correct status for mixed completed and active tasks", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Done task", completed: true, position: "000001" }),
        makeTask({ id: "t-2", title: "Active task", completed: false, position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      const doneStatuses = screen.getAllByText("Done");
      const activeStatuses = screen.getAllByText("Active");

      expect(doneStatuses).toHaveLength(1);
      expect(activeStatuses).toHaveLength(1);

      expect(doneStatuses[0].closest("span")).toHaveClass("text-status-success");
      expect(activeStatuses[0].closest("span")).toHaveClass("text-fg-muted");
    });

    it("displays all priority levels with correct labels", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Urgent task", priority: "urgent", position: "000001" }),
        makeTask({ id: "t-2", title: "High task", priority: "high", position: "000002" }),
        makeTask({ id: "t-3", title: "Medium task", priority: "medium", position: "000003" }),
        makeTask({ id: "t-4", title: "Low task", priority: "low", position: "000004" }),
        makeTask({ id: "t-5", title: "None task", priority: "none", position: "000005" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      expect(screen.getByText("Urgent")).toBeInTheDocument();
      expect(screen.getByText("High")).toBeInTheDocument();
      expect(screen.getByText("Medium")).toBeInTheDocument();
      expect(screen.getByText("Low")).toBeInTheDocument();
      expect(screen.getByText("None")).toBeInTheDocument();
    });
  });

  describe("click-to-filter", () => {
    it("clicking the priority badge toggles the priority URL param (XOR)", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "High task", priority: "high", position: "000001" }),
        makeTask({ id: "t-2", title: "Low task", priority: "low", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));

      expect(getSearchParams().get("priority")).toBe("high");
      expect(screen.getByText("High task")).toBeInTheDocument();
      expect(screen.queryByText("Low task")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));

      expect(getSearchParams().get("priority")).toBeNull();
      expect(screen.getByText("Low task")).toBeInTheDocument();
    });

    it("clicking the assignee cell toggles the assignee URL param (XOR)", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Alice task", assigneeId: "user-1", position: "000001" }),
        makeTask({ id: "t-2", title: "Bob task", assigneeId: "user-2", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      await user.click(screen.getByRole("button", { name: "Filter by assignee: Alice Smith" }));

      expect(getSearchParams().get("assignee")).toBe("user-1");
      expect(screen.getByText("Alice task")).toBeInTheDocument();
      expect(screen.queryByText("Bob task")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Filter by assignee: Alice Smith" }));

      expect(getSearchParams().get("assignee")).toBeNull();
      expect(screen.getByText("Bob task")).toBeInTheDocument();
    });

    it('clicking "Unassigned" toggles the `none` sentinel in the assignee param', async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Unclaimed task", assigneeId: null, position: "000001" }),
        makeTask({ id: "t-2", title: "Alice task", assigneeId: "user-1", position: "000002" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      await user.click(screen.getByRole("button", { name: "Filter by assignee: Unassigned" }));

      expect(getSearchParams().get("assignee")).toBe("none");
      expect(screen.getByText("Unclaimed task")).toBeInTheDocument();
      expect(screen.queryByText("Alice task")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Filter by assignee: Unassigned" }));

      expect(getSearchParams().get("assignee")).toBeNull();
      expect(screen.getByText("Alice task")).toBeInTheDocument();
    });

    it("filter clicks do not open the task detail panel; only the title does", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "High task", priority: "high", assigneeId: "user-1" }),
      ];
      setupProjectMock(tasks);
      renderComponent();

      await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));
      await user.click(screen.getByRole("button", { name: "Filter by assignee: Alice Smith" }));

      const params = getSearchParams();
      expect(params.get("task")).toBeNull();
      expect(params.get("priority")).toBe("high");
      expect(params.get("assignee")).toBe("user-1");

      await user.click(screen.getByRole("button", { name: "High task" }));
      expect(getSearchParams().get("task")).toBe("t-1");
    });

    it("row selection is unaffected by filter clicks", async () => {
      const user = userEvent.setup();
      const tasks = [makeTask({ id: "t-1", title: "High task", priority: "high" })];
      setupProjectMock(tasks);
      renderComponent();

      await user.click(screen.getByRole("checkbox", { name: "Select row t-1" }));
      await waitFor(() => {
        expect(screen.getByText("1 selected")).toBeInTheDocument();
      });

      await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));

      expect(getSearchParams().get("priority")).toBe("high");
      expect(screen.getByText("1 selected")).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Select row t-1" })).toBeChecked();
    });
  });

  describe("due dates", () => {
    it.each(["America/New_York", "Australia/Sydney"])("shows the stored day in %s", (zone) => {
      vi.stubEnv("TZ", zone);
      setupProjectMock([
        makeTask({ id: "t-1", title: "Saved", dueDate: "2026-04-15T00:00:00.000Z" }),
        makeTask({ id: "t-2", title: "Unsent", dueDate: "2026-04-15" }),
      ]);
      renderComponent();

      expect(screen.getAllByText(new Date(2026, 3, 15).toLocaleDateString())).toHaveLength(2);
      vi.unstubAllEnvs();
    });
  });

  describe("sorting", () => {
    async function sortBy(header: string) {
      const user = userEvent.setup();
      const titles = () =>
        screen.getAllByRole("button", { name: /^Row / }).map((b) => b.textContent?.slice(4));
      await user.click(screen.getByText(header));
      const asc = titles();
      await user.click(screen.getByText(header));
      return { asc, desc: titles() };
    }

    it("orders priority by urgency, with no priority last both ways", async () => {
      setupProjectMock(
        (["none", "low", "urgent", "medium", "high"] as const).map((priority) =>
          makeTask({ id: priority, title: `Row ${priority}`, priority })
        )
      );
      renderComponent();

      expect(await sortBy("Priority")).toEqual({
        asc: ["urgent", "high", "medium", "low", "none"],
        desc: ["low", "medium", "high", "urgent", "none"],
      });
    });

    it("orders columns by name, not id", async () => {
      setupProjectMock(
        [
          makeTask({ id: "t-1", title: "Row gone", taskGroupId: "deleted" }),
          makeTask({ id: "t-2", title: "Row todo", taskGroupId: "a" }),
          makeTask({ id: "t-3", title: "Row backlog", taskGroupId: "b" }),
        ],
        [
          makeTaskGroup({ id: "a", name: "To Do" }),
          makeTaskGroup({ id: "b", name: "Backlog", position: "000002" }),
        ]
      );
      renderComponent();

      expect(await sortBy("Group")).toEqual({
        asc: ["backlog", "todo", "gone"],
        desc: ["todo", "backlog", "gone"],
      });
    });

    it("orders people by the name shown, with unassigned last both ways", async () => {
      setupProjectMock([
        makeTask({ id: "t-1", title: "Row nobody", assigneeId: null }),
        makeTask({ id: "t-2", title: "Row left", assigneeId: "a-former-member" }),
        makeTask({ id: "t-3", title: "Row bob", assigneeId: "user-2" }),
        makeTask({ id: "t-4", title: "Row alice", assigneeId: "user-1" }),
      ]);
      renderComponent();

      expect(await sortBy("Assigned to")).toEqual({
        asc: ["alice", "bob", "left", "nobody"],
        desc: ["left", "bob", "alice", "nobody"],
      });
    });

    it("orders saved and unsent due dates together, with undated last both ways", async () => {
      setupProjectMock([
        makeTask({ id: "t-1", title: "Row undated", dueDate: null }),
        makeTask({ id: "t-2", title: "Row second", dueDate: "2026-04-15T00:00:00.000Z" }),
        makeTask({ id: "t-3", title: "Row third", dueDate: "2026-04-16" }),
        makeTask({ id: "t-4", title: "Row first", dueDate: "2026-04-14" }),
      ]);
      renderComponent();

      expect(await sortBy("Due Date")).toEqual({
        asc: ["first", "second", "third", "undated"],
        desc: ["third", "second", "first", "undated"],
      });
    });
  });

  describe("permissions", () => {
    const viewer = [projectMemberFixture({ userId: "user-1", role: "viewer" })];

    it("gives a viewer nothing to select", () => {
      selfRole.workspace = "member";
      setupProjectMock([makeTask({ id: "t-1", title: "Read me" })], undefined, viewer);
      renderComponent();

      expect(screen.getByText("Read me")).toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("drops a selection made before permissions loaded", async () => {
      const user = userEvent.setup();
      selfRole.workspace = "member";
      const tasks = [makeTask({ id: "t-1", title: "Read me" })];
      setupProjectMock(tasks);
      renderComponent();
      await user.click(screen.getByRole("checkbox", { name: "Select row t-1" }));
      expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeInTheDocument();

      roster = viewer;
      act(loadRoster);
      await waitFor(() => expect(screen.queryByRole("checkbox")).not.toBeInTheDocument());
      expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).not.toBeInTheDocument();
    });
  });

  it("says filters are hiding every task rather than that there are none", () => {
    setupProjectMock([makeTask({ id: "t-1", title: "Low task", priority: "low" })]);
    renderComponent("/?priority=urgent");

    expect(screen.queryByText("No tasks yet")).not.toBeInTheDocument();
    expect(screen.getByText("No matching tasks")).toBeInTheDocument();
    expect(screen.getByText("Try changing or clearing your filters.")).toBeInTheDocument();
  });
});
