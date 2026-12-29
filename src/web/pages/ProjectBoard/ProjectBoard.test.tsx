import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Task, TaskGroup } from "@/shared/types/api";
import { api } from "@/web/lib/api/client";
import { taskFixture, taskGroupFixture } from "@/web/test-fixtures";

import ProjectBoard, { COLUMN_TASK_LIMIT, COMPLETION_COLUMN_TASK_LIMIT } from "./ProjectBoard";

const mockUseProject = vi.fn();

vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: (): unknown => mockUseProject(),
}));

let mockPermissions = { canEditTasks: true, canEditColumns: false };

vi.mock("@/web/hooks/use-permissions", () => ({
  useProjectPermissions: () => mockPermissions,
}));

vi.mock("@/web/hooks/use-task-filters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/web/hooks/use-task-filters")>();
  return {
    ...actual,
    useTaskFilters: (tasks: Task[]) => ({
      filteredTasks: tasks,
      hasActiveFilters: false,
      clearFilters: vi.fn(),
    }),
  };
});

vi.mock("@/web/components/ui/ToastContext", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Test Workspace", slug: "test" },
    members: [],
    refetch: vi.fn(),
  }),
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

const capturedSortableContextItems: string[][] = [];

type CapturedDragEnd = (event: { active: { id: string }; over: { id: string } | null }) => void;
let capturedOnDragEnd: CapturedDragEnd | null = null;

vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, onDragEnd }: { children: ReactNode; onDragEnd: CapturedDragEnd }) => {
    capturedOnDragEnd = onDragEnd;
    return <>{children}</>;
  },
  DragOverlay: () => null,
  KeyboardSensor: class {},
  MouseSensor: class {},
  TouchSensor: class {},
  closestCorners: vi.fn(),
  useSensor: vi.fn(() => undefined),
  useSensors: vi.fn(() => []),
}));

vi.mock("@dnd-kit/sortable", () => ({
  SortableContext: ({ children, items }: { children: ReactNode; items: string[] }) => {
    capturedSortableContextItems.push([...items]);
    return <div data-testid="sortable-context">{children}</div>;
  },
  sortableKeyboardCoordinates: vi.fn(),
  horizontalListSortingStrategy: vi.fn(),
  verticalListSortingStrategy: vi.fn(),
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: null,
    isDragging: false,
  }),
  arrayMove: vi.fn(),
}));

vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => "" } },
}));

function makeTask(index: number, groupId: string): Task {
  return taskFixture({
    id: `task-${index}`,
    title: `Task ${index}`,
    taskGroupId: groupId,
    position: String(index).padStart(6, "0"),
  });
}

function makeTasks(count: number, groupId: string): Task[] {
  return Array.from({ length: count }, (_, i) => makeTask(i + 1, groupId));
}

function makeGroup(
  id: string,
  name: string,
  position: string,
  isCompletionGroup = false
): TaskGroup {
  return taskGroupFixture({ id, name, isCompletionGroup, position });
}

function setupProjectMock(groups: TaskGroup[], tasks: Task[]) {
  const ctx = {
    project: { id: "proj-1", name: "Test Project" },
    members: [],
    taskGroups: groups,
    tasks,
    refetchTasks: vi.fn(),
    refetchTaskGroups: vi.fn(),
    refetch: vi.fn(),
    updateProject: vi.fn(),
  };
  mockUseProject.mockReturnValue(ctx);
  return ctx;
}

function LocationSpy() {
  return <div data-testid="location-search">{useLocation().search}</div>;
}

function searchParams(): URLSearchParams {
  return new URLSearchParams(screen.getByTestId("location-search").textContent ?? "");
}

function renderBoard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ProjectBoard />
        <LocationSpy />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedSortableContextItems.length = 0;
  mockPermissions = { canEditTasks: true, canEditColumns: false };
});

describe("Board column task cap", () => {
  const group = makeGroup("g1", "To Do", "a");

  describe("rendering limits", () => {
    it("renders all tasks when column has fewer than COLUMN_TASK_LIMIT tasks", () => {
      const tasks = makeTasks(10, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      for (let i = 1; i <= 10; i++) {
        expect(screen.getByText(`Task ${i}`)).toBeInTheDocument();
      }

      expect(screen.queryByText(/Show .* more task/)).not.toBeInTheDocument();
    });

    it("renders all tasks when column has exactly COLUMN_TASK_LIMIT tasks", () => {
      const tasks = makeTasks(COLUMN_TASK_LIMIT, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      for (let i = 1; i <= COLUMN_TASK_LIMIT; i++) {
        expect(screen.getByText(`Task ${i}`)).toBeInTheDocument();
      }

      expect(screen.queryByText(/Show .* more task/)).not.toBeInTheDocument();
    });

    it("renders only COLUMN_TASK_LIMIT tasks when column has more", () => {
      const totalTasks = 45;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      for (let i = 1; i <= COLUMN_TASK_LIMIT; i++) {
        expect(screen.getByText(`Task ${i}`)).toBeInTheDocument();
      }

      for (let i = COLUMN_TASK_LIMIT + 1; i <= totalTasks; i++) {
        expect(screen.queryByText(`Task ${i}`)).not.toBeInTheDocument();
      }
    });

    it("shows total task count in the column header badge, not visible count", () => {
      const totalTasks = 45;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      expect(screen.getByText(String(totalTasks))).toBeInTheDocument();
    });
  });

  describe('"Show more" button', () => {
    it("displays correct hidden count text", () => {
      const totalTasks = 45;
      const hiddenCount = totalTasks - COLUMN_TASK_LIMIT;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      expect(screen.getByText(`Show ${hiddenCount} more tasks`)).toBeInTheDocument();
    });

    it("uses correct singular form when only 1 task is hidden", () => {
      const tasks = makeTasks(COLUMN_TASK_LIMIT + 1, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      expect(screen.getByText("Show 1 more task")).toBeInTheDocument();
    });

    it("uses plural form when multiple tasks are hidden", () => {
      const tasks = makeTasks(COLUMN_TASK_LIMIT + 5, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      expect(screen.getByText("Show 5 more tasks")).toBeInTheDocument();
    });

    it("reveals all tasks when clicked", async () => {
      const user = userEvent.setup();
      const totalTasks = 45;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      expect(screen.queryByText(`Task ${totalTasks}`)).not.toBeInTheDocument();

      const showMoreBtn = screen.getByText(/Show \d+ more tasks/);
      await user.click(showMoreBtn);

      for (let i = 1; i <= totalTasks; i++) {
        expect(screen.getByText(`Task ${i}`)).toBeInTheDocument();
      }

      expect(screen.queryByText(/Show .* more task/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
    });

    it('collapses back to the cap when "Show less" is clicked', async () => {
      const user = userEvent.setup();
      const totalTasks = 45;
      setupProjectMock([group], makeTasks(totalTasks, "g1"));
      renderBoard();

      await user.click(screen.getByText(/Show \d+ more tasks/));
      await user.click(screen.getByRole("button", { name: "Show less" }));

      expect(screen.queryByText(`Task ${totalTasks}`)).not.toBeInTheDocument();
      expect(
        screen.getByText(`Show ${totalTasks - COLUMN_TASK_LIMIT} more tasks`)
      ).toBeInTheDocument();
    });
  });

  describe("done column", () => {
    const doneGroup = makeGroup("g1", "Done", "a", true);

    it("caps at COMPLETION_COLUMN_TASK_LIMIT, lower than ordinary columns", () => {
      expect(COMPLETION_COLUMN_TASK_LIMIT).toBeLessThan(COLUMN_TASK_LIMIT);
      const totalTasks = 25;
      setupProjectMock([doneGroup], makeTasks(totalTasks, "g1"));
      renderBoard();

      expect(screen.getByText(`Task ${COMPLETION_COLUMN_TASK_LIMIT}`)).toBeInTheDocument();
      expect(
        screen.queryByText(`Task ${COMPLETION_COLUMN_TASK_LIMIT + 1}`)
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(`Show ${totalTasks - COMPLETION_COLUMN_TASK_LIMIT} more tasks`)
      ).toBeInTheDocument();
    });

    it("places a task dropped on the done column at the top so it stays visible", async () => {
      const todo = makeGroup("g1", "To Do", "a");
      const done = makeGroup("g2", "Done", "b", true);
      const dropped = makeTask(1, "g1");
      const doneTasks = Array.from({ length: 20 }, (_, i) => makeTask(100 + i, "g2"));
      setupProjectMock([todo, done], [dropped, ...doneTasks]);
      vi.mocked(api.patch).mockResolvedValue({ task: dropped });
      renderBoard();

      capturedOnDragEnd?.({ active: { id: "task-task-1" }, over: { id: "group-g2" } });

      await waitFor(() => expect(api.patch).toHaveBeenCalled());
      const [url, body] = vi.mocked(api.patch).mock.calls[0];
      expect(url).toBe("/api/tasks/task-1/move");
      const { taskGroupId, position } = body as { taskGroupId: string; position: string };
      expect(taskGroupId).toBe("g2");
      expect(position < doneTasks[0].position).toBe(true);
    });

    it("places a task dropped on an ordinary column at the end", async () => {
      const todo = makeGroup("g1", "To Do", "a");
      const doing = makeGroup("g2", "Doing", "b");
      const dropped = makeTask(1, "g1");
      const doingTasks = Array.from({ length: 5 }, (_, i) => makeTask(100 + i, "g2"));
      setupProjectMock([todo, doing], [dropped, ...doingTasks]);
      vi.mocked(api.patch).mockResolvedValue({ task: dropped });
      renderBoard();

      capturedOnDragEnd?.({ active: { id: "task-task-1" }, over: { id: "group-g2" } });

      await waitFor(() => expect(api.patch).toHaveBeenCalled());
      const { position } = vi.mocked(api.patch).mock.calls[0][1] as { position: string };
      expect(position > doingTasks[doingTasks.length - 1].position).toBe(true);
    });
  });

  describe("SortableContext integration", () => {
    it("provides only visible task IDs to SortableContext when collapsed", () => {
      const totalTasks = 45;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      const taskContextCaptures = capturedSortableContextItems.filter(
        (items) => items.length > 0 && items[0].startsWith("task-")
      );

      expect(taskContextCaptures.length).toBeGreaterThan(0);
      const lastTaskCapture = taskContextCaptures[taskContextCaptures.length - 1];
      expect(lastTaskCapture).toHaveLength(COLUMN_TASK_LIMIT);
    });

    it("provides all task IDs to SortableContext after expanding", async () => {
      const user = userEvent.setup();
      const totalTasks = 45;
      const tasks = makeTasks(totalTasks, "g1");
      setupProjectMock([group], tasks);
      renderBoard();

      const showMoreBtn = screen.getByText(/Show \d+ more tasks/);
      await user.click(showMoreBtn);

      const taskContextCaptures = capturedSortableContextItems.filter(
        (items) => items.length > 0 && items[0].startsWith("task-")
      );

      const lastTaskCapture = taskContextCaptures[taskContextCaptures.length - 1];
      expect(lastTaskCapture).toHaveLength(totalTasks);
    });
  });

  describe("multiple columns", () => {
    it("each column independently tracks its own expansion state", async () => {
      const user = userEvent.setup();
      const group1 = makeGroup("g1", "To Do", "a");
      const group2 = makeGroup("g2", "In Progress", "b");

      const tasksG1 = makeTasks(35, "g1");
      const tasksG2 = Array.from({ length: 40 }, (_, i) => ({
        ...makeTask(100 + i + 1, "g2"),
        title: `Progress ${i + 1}`,
      }));
      const allTasks = [...tasksG1, ...tasksG2];

      setupProjectMock([group1, group2], allTasks);
      renderBoard();

      const showMoreBtns = screen.getAllByText(/Show \d+ more task/);
      expect(showMoreBtns).toHaveLength(2);

      const g1Btn = screen.getByText("Show 5 more tasks");
      await user.click(g1Btn);

      const remaining = screen.getAllByText(/Show \d+ more task/);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].textContent).toBe("Show 10 more tasks");
    });
  });
});

describe("click-to-filter on card chips", () => {
  const group = makeGroup("g1", "To Do", "a");

  function makeFilterableTask(): Task {
    return {
      ...makeTask(1, "g1"),
      priority: "high",
      assigneeId: "user-1",
      assigneeName: "Alice Smith",
      labels: [{ id: "label-1", name: "Bug", color: "#dc2626" }],
    };
  }

  it("clicking the priority indicator toggles the priority filter without opening task detail", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], [makeFilterableTask()]);
    renderBoard();

    const priorityButton = screen.getByRole("button", {
      name: "Filter by priority: High",
    });

    await user.click(priorityButton);
    expect(searchParams().get("priority")).toBe("high");
    expect(searchParams().get("task")).toBeNull();

    await user.click(priorityButton);
    expect(searchParams().get("priority")).toBeNull();
    expect(searchParams().get("task")).toBeNull();
  });

  it("clicking the assignee avatar toggles the assignee filter without opening task detail", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], [makeFilterableTask()]);
    renderBoard();

    const assigneeButton = screen.getByRole("button", {
      name: "Filter by assignee: Alice Smith",
    });

    await user.click(assigneeButton);
    expect(searchParams().get("assignee")).toBe("user-1");
    expect(searchParams().get("task")).toBeNull();

    await user.click(assigneeButton);
    expect(searchParams().get("assignee")).toBeNull();
    expect(searchParams().get("task")).toBeNull();
  });

  it("clicking a label chip toggles the label filter without opening task detail", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], [makeFilterableTask()]);
    renderBoard();

    const labelButton = screen.getByRole("button", {
      name: "Filter by label: Bug",
    });

    await user.click(labelButton);
    expect(searchParams().get("label")).toBe("label-1");
    expect(searchParams().get("task")).toBeNull();

    await user.click(labelButton);
    expect(searchParams().get("label")).toBeNull();
    expect(searchParams().get("task")).toBeNull();
  });

  it("XORs into an existing filter list instead of replacing it", async () => {
    const user = userEvent.setup();
    const taskA = makeFilterableTask();
    const taskB: Task = {
      ...makeTask(2, "g1"),
      priority: "low",
    };
    setupProjectMock([group], [taskA, taskB]);
    renderBoard();

    await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));
    await user.click(screen.getByRole("button", { name: "Filter by priority: Low" }));

    expect(searchParams().get("priority")).toBe("high,low");

    await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));
    expect(searchParams().get("priority")).toBe("low");
  });

  it("clicking the card body (not a chip) still opens the task detail", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], [makeFilterableTask()]);
    renderBoard();

    await user.click(screen.getByText("Task 1"));
    expect(searchParams().get("task")).toBe("task-1");
  });

  it("opening the task detail preserves active filter params (regression: object-form setSearchParams wiped them)", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], [makeFilterableTask()]);
    renderBoard();

    await user.click(screen.getByRole("button", { name: "Filter by priority: High" }));
    expect(searchParams().get("priority")).toBe("high");

    await user.click(screen.getByText("Task 1"));
    expect(searchParams().get("task")).toBe("task-1");
    expect(searchParams().get("priority")).toBe("high");
  });
});

async function openTaskMenu(user: ReturnType<typeof userEvent.setup>, taskIndex: number) {
  const triggers = screen.getAllByRole("button", { name: "Task actions" });
  await user.click(triggers[taskIndex]);
}

describe("viewer permissions", () => {
  const group = makeGroup("g1", "To Do", "a");

  it("hides the card actions menu when the user cannot edit tasks", () => {
    mockPermissions = { canEditTasks: false, canEditColumns: false };
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    expect(screen.getByText("Task 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Task actions" })).not.toBeInTheDocument();
  });

  it("renders the card actions menu for a user who can edit tasks", () => {
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    expect(screen.getAllByRole("button", { name: "Task actions" })).toHaveLength(3);
  });

  it("drops the grab cursor on cards and column headers for a viewer", () => {
    mockPermissions = { canEditTasks: false, canEditColumns: false };
    setupProjectMock([group], makeTasks(1, "g1"));
    renderBoard();

    const card = screen.getByText("Task 1").closest(".group");
    expect(card).toHaveClass("cursor-pointer");
    expect(card).not.toHaveClass("cursor-grab");
    expect(screen.getByText("To Do")).not.toHaveClass("cursor-grab");
  });

  it("keeps the grab cursor on cards and column headers for an editor", () => {
    setupProjectMock([group], makeTasks(1, "g1"));
    renderBoard();

    const card = screen.getByText("Task 1").closest(".group");
    expect(card).toHaveClass("cursor-grab");
    expect(screen.getByText("To Do")).toHaveClass("cursor-grab");
  });
});

it.each([true, false])("offers the column controls when columns may be edited: %s", (may) => {
  mockPermissions = { canEditTasks: true, canEditColumns: may };
  setupProjectMock([makeGroup("g1", "To Do", "a")], []);
  renderBoard();

  const shown = may ? 1 : 0;
  for (const name of ["Column actions", "Change column color", /Add Section/]) {
    expect(screen.queryAllByRole("button", { name })).toHaveLength(shown);
  }
});

describe("within-column reorder menu", () => {
  const group = makeGroup("g1", "To Do", "a");

  beforeEach(() => {
    vi.mocked(api.patch).mockResolvedValue({ task: makeTask(2, "g1") });
  });

  it("renders Move up / Move down items in the card menu", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    await openTaskMenu(user, 1);

    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Move down" })).toBeInTheDocument();
  });

  it("disables Move up for the first task (already at the top)", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    await openTaskMenu(user, 0);
    expect(screen.getByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByRole("menuitem", { name: "Move down" })).not.toHaveAttribute(
      "aria-disabled"
    );
  });

  it("disables Move down for the last task (already at the bottom)", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    await openTaskMenu(user, 2);
    expect(screen.getByRole("menuitem", { name: "Move down" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByRole("menuitem", { name: "Move up" })).not.toHaveAttribute("aria-disabled");
  });

  it("Move down on the middle task PATCHes the move endpoint with the same group and a new position", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    await openTaskMenu(user, 1);
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        "/api/tasks/task-2/move",
        expect.objectContaining({ taskGroupId: "g1" })
      );
    });

    const moveCall = vi.mocked(api.patch).mock.calls[0] as [
      string,
      { taskGroupId: string; position: string },
    ];
    expect(moveCall[1].position > "000003").toBe(true);
  });

  it("Move up on the middle task computes a position between the two preceding tasks", async () => {
    const user = userEvent.setup();
    setupProjectMock([group], makeTasks(3, "g1"));
    renderBoard();

    await openTaskMenu(user, 1);
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        "/api/tasks/task-2/move",
        expect.objectContaining({ taskGroupId: "g1" })
      );
    });

    const moveCall = vi.mocked(api.patch).mock.calls[0] as [
      string,
      { taskGroupId: string; position: string },
    ];
    expect(moveCall[1].position < "000001").toBe(true);
  });
});
