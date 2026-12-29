import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectMember, Task } from "@/shared/types/api";
import type { ProjectRole } from "@/shared/types/roles";
import { projectMembersQuery } from "@/web/lib/queries";
import {
  dueDateInDays,
  projectMemberFixture,
  taskFixture,
  taskGroupFixture,
} from "@/web/test-fixtures";

const mockUseProject = vi.fn();

vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: (): unknown => mockUseProject(),
}));

vi.mock("@/web/contexts/WorkspaceContext", async () => {
  const { DEFAULT_WORKSPACE_POLICY } = await import("@/shared/types/workspace-policy");
  return {
    useWorkspace: () => ({
      workspace: {
        id: "ws-1",
        name: "Test Workspace",
        slug: "test",
        policy: DEFAULT_WORKSPACE_POLICY,
      },
      role: "member",
      members: [],
      refetch: vi.fn(),
    }),
  };
});

let mockCompletedFilter: boolean | null = null;

vi.mock("@/web/hooks/use-task-filters", () => ({
  useTaskFilters: (tasks: Task[]) => ({
    filteredTasks: tasks,
    filters: {
      assigneeIds: [],
      priorities: [],
      get completed() {
        return mockCompletedFilter;
      },
      dueDateFrom: null,
      dueDateTo: null,
      labelIds: [],
    },
    hasActiveFilters: false,
    clearFilters: vi.fn(),
  }),
}));

vi.mock("@/web/hooks/use-document-title", () => ({
  useDocumentTitle: vi.fn(),
}));

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/web/lib/api/client", () => ({
  api: Object.assign(vi.fn(), {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({
    data: {
      user: { id: "user-1", name: "Alice", email: "alice@test.com", image: null },
    },
  }),
}));

import { api } from "@/web/lib/api/client";
const mockPost = api.post as ReturnType<typeof vi.fn>;
const mockPatch = api.patch as ReturnType<typeof vi.fn>;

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

const { default: ProjectTimeline } = await import("./ProjectTimeline");

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return taskFixture({
    taskGroupId: "tg-1",
    position: "000001",
    ...overrides,
  });
}

let roster: ProjectMember[] = [];

function setupProjectMock(tasks: Task[], selfRole: ProjectRole = "admin") {
  roster = [
    projectMemberFixture({
      userId: "user-1",
      role: selfRole,
      user: { name: "Alice", email: "alice@test.com" },
    }),
    projectMemberFixture({ userId: "user-2", user: { name: "Bob", email: "bob@test.com" } }),
  ];
  mockUseProject.mockReturnValue({
    project: { id: "proj-1", name: "Test Project", workspaceId: "ws-1" },
    members: roster,
    taskGroups: [
      taskGroupFixture({ id: "tg-1", name: "To Do", position: "a" }),
      taskGroupFixture({ id: "tg-2", name: "Done", isCompletionGroup: true, position: "b" }),
    ],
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
  return <div data-testid="location">{useLocation().search}</div>;
}

function renderTimeline(initialEntries: string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  queryClient.setQueryData(projectMembersQuery("proj-1").queryKey, { members: roster });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ProjectTimeline />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompletedFilter = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ProjectTimeline", () => {
  describe("time bucket grouping", () => {
    it("groups overdue tasks into the Overdue bucket", () => {
      const tasks = [makeTask({ id: "t-1", title: "Overdue task", dueDate: dueDateInDays(-3) })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Overdue")).toBeInTheDocument();
      expect(screen.getByText("Overdue task")).toBeInTheDocument();
    });

    it("groups tasks due today into the Today bucket", () => {
      const tasks = [makeTask({ id: "t-1", title: "Today task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getAllByText("Today").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Today task")).toBeInTheDocument();
    });

    it("groups tasks due later this week into This Week bucket", () => {
      const now = new Date();
      const dayOfWeek = now.getDay();
      const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
      if (daysUntilSunday >= 2) {
        const tasks = [makeTask({ id: "t-1", title: "This week task", dueDate: dueDateInDays(2) })];
        setupProjectMock(tasks);
        renderTimeline();
        expect(screen.getByText("This Week")).toBeInTheDocument();
        expect(screen.getByText("This week task")).toBeInTheDocument();
      }
    });

    it("places tasks without a due date in the Unscheduled bucket", () => {
      const tasks = [makeTask({ id: "t-1", title: "No date task", dueDate: null })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Unscheduled")).toBeInTheDocument();
      expect(screen.getByText("No date task")).toBeInTheDocument();
    });

    it("places tasks far in the future into the Later bucket", () => {
      const tasks = [makeTask({ id: "t-1", title: "Far future task", dueDate: dueDateInDays(90) })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Later")).toBeInTheDocument();
      expect(screen.getByText("Far future task")).toBeInTheDocument();
    });

    it("distributes tasks into multiple buckets correctly", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Overdue one", dueDate: dueDateInDays(-5) }),
        makeTask({ id: "t-2", title: "Today one", dueDate: dueDateInDays(0) }),
        makeTask({ id: "t-3", title: "No date one", dueDate: null }),
        makeTask({ id: "t-4", title: "Way later", dueDate: dueDateInDays(120) }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Overdue")).toBeInTheDocument();
      expect(screen.getAllByText("Today").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Unscheduled")).toBeInTheDocument();
      expect(screen.getByText("Later")).toBeInTheDocument();

      expect(screen.getByText("Overdue one")).toBeInTheDocument();
      expect(screen.getByText("Today one")).toBeInTheDocument();
      expect(screen.getByText("No date one")).toBeInTheDocument();
      expect(screen.getByText("Way later")).toBeInTheDocument();
    });

    it("shows task counts as badges in each bucket header", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Overdue A", dueDate: dueDateInDays(-2) }),
        makeTask({ id: "t-2", title: "Overdue B", dueDate: dueDateInDays(-1) }),
        makeTask({ id: "t-3", title: "No date X", dueDate: null }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      const overdueSection = screen.getByText("Overdue").closest(".accordion-item");
      expect(overdueSection).not.toBeNull();
      expect(within(overdueSection! as HTMLElement).getByText("2")).toBeInTheDocument();

      const unscheduledSection = screen.getByText("Unscheduled").closest(".accordion-item");
      expect(unscheduledSection).not.toBeNull();
      expect(within(unscheduledSection! as HTMLElement).getByText("1")).toBeInTheDocument();
    });
  });

  describe("Unscheduled section", () => {
    it("renders the CalendarOff icon for unscheduled section", () => {
      const tasks = [makeTask({ id: "t-1", title: "No date", dueDate: null })];
      setupProjectMock(tasks);
      renderTimeline();

      const trigger = screen.getByText("Unscheduled").closest("button");
      expect(trigger).not.toBeNull();
      expect(trigger!.className).toContain("text-fg-muted");
    });

    it("shows multiple unscheduled tasks", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Backlog A", dueDate: null }),
        makeTask({ id: "t-2", title: "Backlog B", dueDate: null }),
        makeTask({ id: "t-3", title: "Backlog C", dueDate: null }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Backlog A")).toBeInTheDocument();
      expect(screen.getByText("Backlog B")).toBeInTheDocument();
      expect(screen.getByText("Backlog C")).toBeInTheDocument();
    });
  });

  describe("task row display", () => {
    it("renders task title", () => {
      const tasks = [makeTask({ id: "t-1", title: "Important task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Important task")).toBeInTheDocument();
    });

    it("renders assignee avatar when assigned", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Assigned task",
          dueDate: dueDateInDays(0),
          assigneeId: "user-1",
          assigneeName: "Alice",
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByLabelText("Change assigned person")).toBeInTheDocument();
    });

    it("renders assign button when unassigned", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Unassigned task",
          dueDate: dueDateInDays(0),
          assigneeId: null,
          assigneeName: undefined,
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByLabelText("Assign task")).toBeInTheDocument();
    });

    it("renders priority badge for high-priority tasks", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Urgent task",
          dueDate: dueDateInDays(0),
          priority: "high",
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("High")).toBeInTheDocument();
    });

    it("renders formatted due date", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Dated task", dueDate: "2999-03-08T00:00:00.000Z" }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Mar 8")).toBeInTheDocument();
    });

    it("applies line-through styling to completed tasks", () => {
      mockCompletedFilter = true;
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Done task",
          dueDate: dueDateInDays(0),
          completed: true,
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      const title = screen.getByText("Done task");
      expect(title.className).toContain("line-through");
    });
  });

  describe("checkbox toggle", () => {
    it("calls the complete endpoint when checking an incomplete task", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Complete me", dueDate: dueDateInDays(0), completed: false }),
      ];
      setupProjectMock(tasks);

      mockPost.mockResolvedValueOnce({
        task: { ...tasks[0], completed: true },
      });

      renderTimeline();

      const checkbox = screen.getByRole("checkbox", { name: /Mark "Complete me" as complete/ });
      await user.click(checkbox);

      await waitFor(() => {
        expect(mockPost).toHaveBeenCalledWith("/api/tasks/t-1/complete", {});
      });
    });

    it("calls the uncomplete endpoint when unchecking a completed task", async () => {
      mockCompletedFilter = true;
      const user = userEvent.setup();
      const tasks = [
        makeTask({ id: "t-1", title: "Undo me", dueDate: dueDateInDays(0), completed: true }),
      ];
      setupProjectMock(tasks);

      mockPost.mockResolvedValueOnce({
        task: { ...tasks[0], completed: false },
      });

      renderTimeline();

      const checkbox = screen.getByRole("checkbox", { name: /Mark "Undo me" as incomplete/ });
      await user.click(checkbox);

      await waitFor(() => {
        expect(mockPost).toHaveBeenCalledWith("/api/tasks/t-1/uncomplete", {});
      });
    });
  });

  describe("dropdown menus", () => {
    it("shows priority options in the priority dropdown", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Priority task",
          dueDate: dueDateInDays(0),
          priority: "none",
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      const priorityTrigger = screen.getByLabelText("Set priority");
      await user.click(priorityTrigger);

      await waitFor(() => {
        expect(screen.getByText("Set priority")).toBeInTheDocument();
        expect(screen.getByText("Urgent")).toBeInTheDocument();
        expect(screen.getByText("Medium")).toBeInTheDocument();
        expect(screen.getByText("Low")).toBeInTheDocument();
      });
    });

    it("calls API to update priority when selected", async () => {
      const user = userEvent.setup();
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Priority task",
          dueDate: dueDateInDays(0),
          priority: "none",
        }),
      ];
      setupProjectMock(tasks);
      mockPatch.mockResolvedValueOnce({ task: { ...tasks[0], priority: "urgent" } });
      renderTimeline();

      const priorityTrigger = screen.getByLabelText("Set priority");
      await user.click(priorityTrigger);

      await waitFor(() => {
        expect(screen.getByText("Urgent")).toBeInTheDocument();
      });

      await user.click(screen.getByText("Urgent"));

      await waitFor(() => {
        expect(mockPatch).toHaveBeenCalledWith("/api/tasks/t-1", { priority: "urgent" });
      });
    });

    it("shows assignee options in the assign dropdown", async () => {
      const user = userEvent.setup();
      const tasks = [makeTask({ id: "t-1", title: "Assign task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks);
      renderTimeline();

      const assignTrigger = screen.getByLabelText("Assign task");
      await user.click(assignTrigger);

      await waitFor(() => {
        expect(screen.getByText("Assign to")).toBeInTheDocument();
        expect(screen.getByText("Unassigned")).toBeInTheDocument();
        expect(screen.getByText("Alice")).toBeInTheDocument();
        expect(screen.getByText("Bob")).toBeInTheDocument();
      });
    });

    it("renders the task actions three-dot menu", () => {
      const tasks = [makeTask({ id: "t-1", title: "Actions task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByLabelText("Task actions")).toBeInTheDocument();
    });

    it("hides the task actions menu from a project viewer", () => {
      const tasks = [makeTask({ id: "t-1", title: "Actions task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks, "viewer");
      renderTimeline();

      expect(screen.getByText("Actions task")).toBeInTheDocument();
      expect(screen.queryByLabelText("Task actions")).not.toBeInTheDocument();
    });
  });

  describe("selection", () => {
    async function ctrlClick(title: string) {
      const user = userEvent.setup();
      await user.keyboard("{Control>}");
      await user.click(screen.getByText(title));
      await user.keyboard("{/Control}");
    }

    it("lets an editor select with a modified click", async () => {
      setupProjectMock([makeTask({ id: "t-1", title: "Pick me", dueDate: dueDateInDays(0) })]);
      renderTimeline();
      await ctrlClick("Pick me");
      expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeInTheDocument();
    });

    it("opens the task instead when a viewer does the same", async () => {
      setupProjectMock(
        [makeTask({ id: "t-1", title: "Pick me", dueDate: dueDateInDays(0) })],
        "viewer"
      );
      renderTimeline();
      await ctrlClick("Pick me");
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      expect(screen.getByTestId("location")).toHaveTextContent("?task=t-1");
    });
  });

  describe("completed task exclusion", () => {
    it("excludes completed tasks from the timeline by default", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Active task", dueDate: dueDateInDays(0), completed: false }),
        makeTask({ id: "t-2", title: "Done task", dueDate: dueDateInDays(0), completed: true }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Active task")).toBeInTheDocument();
      expect(screen.queryByText("Done task")).not.toBeInTheDocument();
    });

    it("shows finished past work without any overdue styling", () => {
      mockCompletedFilter = true;
      setupProjectMock([
        makeTask({ id: "t-1", title: "Old win", dueDate: dueDateInDays(-3), completed: true }),
      ]);
      renderTimeline();

      expect(screen.getByText("Earlier")).toBeInTheDocument();
      expect(screen.getByLabelText("Change due date")).not.toHaveClass("text-status-error");
      expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
    });

    it("shows completed tasks when Status filter is set to Completed", () => {
      mockCompletedFilter = true;
      const tasks = [
        makeTask({ id: "t-1", title: "Done task", dueDate: dueDateInDays(0), completed: true }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      expect(screen.getByText("Done task")).toBeInTheDocument();
    });
  });

  describe("empty state", () => {
    it("shows empty state when there are no tasks", () => {
      setupProjectMock([]);
      renderTimeline();

      expect(screen.getByText("No tasks")).toBeInTheDocument();
      expect(screen.getByText("Create tasks to see them on the timeline")).toBeInTheDocument();
    });

    it("does not show accordion when there are no tasks", () => {
      setupProjectMock([]);
      renderTimeline();

      expect(screen.queryByRole("region")).not.toBeInTheDocument();
    });
  });

  describe("accordion expand/collapse", () => {
    it("auto-expands Overdue and Today buckets by default", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Overdue task", dueDate: dueDateInDays(-2) }),
        makeTask({ id: "t-2", title: "Today task", dueDate: dueDateInDays(0) }),
        makeTask({ id: "t-3", title: "Later task", dueDate: dueDateInDays(90) }),
      ];
      setupProjectMock(tasks);
      renderTimeline();

      const overdueTrigger = screen.getByText("Overdue").closest("button");
      expect(overdueTrigger).not.toBeNull();
      expect(overdueTrigger!.getAttribute("aria-expanded")).toBe("true");

      const todayTrigger = screen
        .getAllByText("Today")
        .find((el) => el.closest(".accordion-trigger-text"))
        ?.closest("button");
      expect(todayTrigger).not.toBeNull();
      expect(todayTrigger!.getAttribute("aria-expanded")).toBe("true");

      const laterTrigger = screen.getByText("Later").closest("button");
      expect(laterTrigger).not.toBeNull();
      expect(laterTrigger!.getAttribute("aria-expanded")).toBe("false");
    });

    it("toggles accordion section when trigger is clicked", async () => {
      const user = userEvent.setup();
      const tasks = [makeTask({ id: "t-1", title: "Later task", dueDate: dueDateInDays(90) })];
      setupProjectMock(tasks);
      renderTimeline();

      const laterTrigger = screen.getByText("Later").closest("button");
      expect(laterTrigger).not.toBeNull();

      expect(laterTrigger!.getAttribute("aria-expanded")).toBe("false");

      await user.click(laterTrigger!);
      expect(laterTrigger!.getAttribute("aria-expanded")).toBe("true");

      await user.click(laterTrigger!);
      expect(laterTrigger!.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("loading state", () => {
    it("shows a spinner when project is not loaded", () => {
      mockUseProject.mockReturnValue({
        project: null,
        members: [],
        taskGroups: [],
        tasks: [],
        refetchTasks: vi.fn(),
        refetchTaskGroups: vi.fn(),
        refetch: vi.fn(),
        updateProject: vi.fn(),
        updateTask: vi.fn(),
        updateTaskGroup: vi.fn(),
        removeTaskGroup: vi.fn(),
        addTaskGroup: vi.fn(),
      });
      renderTimeline();

      expect(screen.queryByText("Timeline")).not.toBeInTheDocument();
    });
  });

  describe("page heading", () => {
    it("renders the Timeline heading", () => {
      setupProjectMock([]);
      renderTimeline();

      expect(screen.getByText("Timeline")).toBeInTheDocument();
    });
  });

  describe("GroupBy dropdown", () => {
    it("renders with 'Group: Due Date' by default", () => {
      setupProjectMock([]);
      renderTimeline();

      expect(screen.getByText("Group: Due Date")).toBeInTheDocument();
    });

    it("shows all five grouping options when clicked", async () => {
      const user = userEvent.setup();
      setupProjectMock([]);
      renderTimeline();

      await user.click(screen.getByText("Group: Due Date"));

      await waitFor(() => {
        expect(screen.getByText("Group by")).toBeInTheDocument();
        expect(screen.getByText("Due Date")).toBeInTheDocument();
        expect(screen.getByText("Priority")).toBeInTheDocument();
        expect(screen.getByText("Task Group")).toBeInTheDocument();
        expect(screen.getByText("Assignee")).toBeInTheDocument();
        expect(screen.getByText("Label")).toBeInTheDocument();
      });
    });

    it("shows the correct label when groupBy URL param is set", () => {
      setupProjectMock([]);
      renderTimeline(["/?groupBy=priority"]);

      expect(screen.getByText("Group: Priority")).toBeInTheDocument();
    });
  });

  describe("priority grouping", () => {
    it("groups tasks by priority level in order", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Urgent task",
          dueDate: dueDateInDays(0),
          priority: "urgent",
        }),
        makeTask({ id: "t-2", title: "Low task", dueDate: dueDateInDays(1), priority: "low" }),
        makeTask({ id: "t-3", title: "High task", dueDate: dueDateInDays(2), priority: "high" }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=priority"]);

      expect(screen.getByText("Urgent task")).toBeInTheDocument();
      expect(screen.getByText("High task")).toBeInTheDocument();
      expect(screen.getByText("Low task")).toBeInTheDocument();
    });

    it("only shows non-empty priority groups", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "High task", dueDate: dueDateInDays(0), priority: "high" }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=priority"]);

      expect(screen.getAllByText("High").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("High task")).toBeInTheDocument();
      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(1);
    });
  });

  describe("task group grouping", () => {
    it("groups tasks by their task group", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Todo task", taskGroupId: "tg-1", dueDate: dueDateInDays(0) }),
        makeTask({ id: "t-2", title: "Done task", taskGroupId: "tg-2", dueDate: dueDateInDays(1) }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=taskGroup"]);

      expect(screen.getByText("To Do")).toBeInTheDocument();
      expect(screen.getByText("Done")).toBeInTheDocument();
      expect(screen.getByText("Todo task")).toBeInTheDocument();
      expect(screen.getByText("Done task")).toBeInTheDocument();
    });

    it("hides empty task groups", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Todo task", taskGroupId: "tg-1", dueDate: dueDateInDays(0) }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=taskGroup"]);

      expect(screen.getByText("To Do")).toBeInTheDocument();
      expect(screen.queryByText("Done")).not.toBeInTheDocument();
    });
  });

  describe("assignee grouping", () => {
    it("groups tasks by assignee with Unassigned last", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Alice task",
          assigneeId: "user-1",
          assigneeName: "Alice",
          dueDate: dueDateInDays(0),
        }),
        makeTask({
          id: "t-2",
          title: "Bob task",
          assigneeId: "user-2",
          assigneeName: "Bob",
          dueDate: dueDateInDays(1),
        }),
        makeTask({ id: "t-3", title: "Orphan task", assigneeId: null, dueDate: dueDateInDays(2) }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=assignee"]);

      expect(screen.getByText("Alice task")).toBeInTheDocument();
      expect(screen.getByText("Bob task")).toBeInTheDocument();
      expect(screen.getByText("Orphan task")).toBeInTheDocument();

      expect(screen.getByText("Unassigned")).toBeInTheDocument();

      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(3);
    });

    it("hides empty assignee groups", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Alice task",
          assigneeId: "user-1",
          assigneeName: "Alice",
          dueDate: dueDateInDays(0),
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=assignee"]);

      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(1);
    });
  });

  describe("label grouping", () => {
    const bugLabel = { id: "l-1", name: "Bug", color: "#ef4444" };
    const featureLabel = { id: "l-2", name: "Feature", color: "#3b82f6" };

    it("groups tasks by label with the No label group last", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Bug task", dueDate: dueDateInDays(0), labels: [bugLabel] }),
        makeTask({
          id: "t-2",
          title: "Feature task",
          dueDate: dueDateInDays(1),
          labels: [featureLabel],
        }),
        makeTask({ id: "t-3", title: "Plain task", dueDate: dueDateInDays(2), labels: [] }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=label"]);

      expect(screen.getByText("Bug")).toBeInTheDocument();
      expect(screen.getByText("Feature")).toBeInTheDocument();
      expect(screen.getByText("No label")).toBeInTheDocument();

      expect(screen.getByText("Bug task")).toBeInTheDocument();
      expect(screen.getByText("Feature task")).toBeInTheDocument();
      expect(screen.getByText("Plain task")).toBeInTheDocument();

      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(3);
      const lastItem = accordionItems[accordionItems.length - 1] as HTMLElement;
      expect(within(lastItem).getByText("No label")).toBeInTheDocument();
    });

    it("shows a multi-label task in every matching group with truthful counts", () => {
      const tasks = [
        makeTask({
          id: "t-1",
          title: "Dual task",
          dueDate: dueDateInDays(0),
          labels: [bugLabel, featureLabel],
        }),
        makeTask({
          id: "t-2",
          title: "Bug only task",
          dueDate: dueDateInDays(1),
          labels: [bugLabel],
        }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=label"]);

      expect(screen.getAllByText("Dual task").length).toBe(2);

      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(2);

      const bugSection = screen.getByText("Bug").closest(".accordion-item");
      expect(bugSection).not.toBeNull();
      expect(within(bugSection! as HTMLElement).getByText("2")).toBeInTheDocument();

      const featureSection = screen.getByText("Feature").closest(".accordion-item");
      expect(featureSection).not.toBeNull();
      expect(within(featureSection! as HTMLElement).getByText("1")).toBeInTheDocument();
    });

    it("renders the No label header muted, matching the Unscheduled treatment", () => {
      const tasks = [makeTask({ id: "t-1", title: "Plain task", dueDate: dueDateInDays(0) })];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=label"]);

      const trigger = screen.getByText("No label").closest("button");
      expect(trigger).not.toBeNull();
      expect(trigger!.className).toContain("text-fg-muted");
    });

    it("hides label groups with no tasks", () => {
      const tasks = [
        makeTask({ id: "t-1", title: "Bug task", dueDate: dueDateInDays(0), labels: [bugLabel] }),
      ];
      setupProjectMock(tasks);
      renderTimeline(["/?groupBy=label"]);

      const accordionItems = document.querySelectorAll(".accordion-item");
      expect(accordionItems.length).toBe(1);
      expect(screen.queryByText("No label")).not.toBeInTheDocument();
    });
  });
});
