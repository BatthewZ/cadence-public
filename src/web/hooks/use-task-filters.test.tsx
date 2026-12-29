import { act, renderHook } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { Task } from "@/shared/types/api";
import { taskFixture } from "@/web/test-fixtures";

import {
  FILTER_NONE,
  type TaskFilters,
  useTaskFilterControls,
  useTaskFilters,
} from "./use-task-filters";

function createWrapper(initialEntry = "/") {
  const search = { current: "" };
  function LocationProbe() {
    const location = useLocation();
    useEffect(() => {
      search.current = location.search;
    }, [location.search]);
    return null;
  }
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocationProbe />
        {children}
      </MemoryRouter>
    );
  }
  return { wrapper, search };
}

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return taskFixture({
    title: `Task ${overrides.id}`,
    taskGroupId: "tg-1",
    priority: "medium",
    position: "a0",
    ...overrides,
  });
}

const ids = (tasks: Task[]) => tasks.map((t) => t.id);

describe("useTaskFilterControls", () => {
  it("parses the none sentinel and noDueDate from the URL", () => {
    const { wrapper } = createWrapper("/?assignee=u1,none&label=none&noDueDate=true");
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    expect(result.current.filters.assigneeIds).toEqual(["u1", FILTER_NONE]);
    expect(result.current.filters.labelIds).toEqual([FILTER_NONE]);
    expect(result.current.filters.noDueDate).toBe(true);
  });

  it("round-trips the sentinel through setFilter (serialize then re-parse)", () => {
    const { wrapper, search } = createWrapper("/");
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    act(() => {
      result.current.setFilter("assigneeIds", ["u2", FILTER_NONE]);
    });

    expect(search.current).toBe("?assignee=u2%2Cnone");
    expect(result.current.filters.assigneeIds).toEqual(["u2", FILTER_NONE]);
  });

  describe("setFilters batches multiple keys into one URL update", () => {
    it("sets dueDateFrom and dueDateTo together (quick-pick range)", () => {
      const { wrapper, search } = createWrapper("/");
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      act(() => {
        result.current.setFilters({
          dueDateFrom: "2026-06-01",
          dueDateTo: "2026-06-30",
        });
      });

      expect(search.current).toBe("?dueDateFrom=2026-06-01&dueDateTo=2026-06-30");
      expect(result.current.filters.dueDateFrom).toBe("2026-06-01");
      expect(result.current.filters.dueDateTo).toBe("2026-06-30");
    });

    it('clears the whole due-date dimension at once ("Clear dates")', () => {
      const { wrapper, search } = createWrapper(
        "/?dueDateFrom=2026-06-01&dueDateTo=2026-06-30&noDueDate=true&view=board"
      );
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      act(() => {
        result.current.setFilters({
          dueDateFrom: null,
          dueDateTo: null,
          noDueDate: false,
        });
      });

      expect(search.current).toBe("?view=board");
      expect(result.current.filters.dueDateFrom).toBeNull();
      expect(result.current.filters.dueDateTo).toBeNull();
      expect(result.current.filters.noDueDate).toBe(false);
    });
  });

  it("writes noDueDate=true and removes the param when set back to false", () => {
    const { wrapper, search } = createWrapper("/");
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    act(() => {
      result.current.setFilter("noDueDate", true);
    });
    expect(search.current).toBe("?noDueDate=true");
    expect(result.current.filters.noDueDate).toBe(true);

    act(() => {
      result.current.setFilter("noDueDate", false);
    });
    expect(search.current).toBe("");
    expect(result.current.filters.noDueDate).toBe(false);
  });

  describe("URL trust boundary (regression: gate-found calendar-date bug)", () => {
    it("drops a date-shaped but calendar-invalid dueDateFrom (2030-02-30)", () => {
      const { wrapper } = createWrapper("/?dueDateFrom=2030-02-30");
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      expect(result.current.filters.dueDateFrom).toBeNull();
    });

    it("drops non-date garbage in dueDateTo while keeping a valid dueDateFrom", () => {
      const { wrapper } = createWrapper("/?dueDateFrom=2030-03-01&dueDateTo=banana");
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      expect(result.current.filters.dueDateFrom).toBe("2030-03-01");
      expect(result.current.filters.dueDateTo).toBeNull();
    });

    it("accepts a leap-day date that a naive month/day bound check would reject", () => {
      const { wrapper } = createWrapper("/?dueDateFrom=2028-02-29");
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      expect(result.current.filters.dueDateFrom).toBe("2028-02-29");
    });

    it("drops unknown priority values from the CSV, keeping genuine ones", () => {
      const { wrapper } = createWrapper("/?priority=high,banana,low");
      const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

      expect(result.current.filters.priorities).toEqual(["high", "low"]);
    });
  });

  it("clearFilter removes a single dimension's param", () => {
    const { wrapper, search } = createWrapper("/?noDueDate=true&assignee=none");
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    act(() => {
      result.current.clearFilter("noDueDate");
    });

    expect(search.current).toBe("?assignee=none");
    expect(result.current.filters.noDueDate).toBe(false);
    expect(result.current.filters.assigneeIds).toEqual([FILTER_NONE]);
  });

  it("clearFilters removes all filter params (including noDueDate) but preserves unrelated params", () => {
    const { wrapper, search } = createWrapper(
      "/?assignee=u1,none&priority=high&completed=true&dueDateFrom=2026-06-01&dueDateTo=2026-06-30&noDueDate=true&label=none&view=board"
    );
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    act(() => {
      result.current.clearFilters();
    });

    expect(search.current).toBe("?view=board");
    expect(result.current.filters).toEqual({
      assigneeIds: [],
      priorities: [],
      completed: null,
      dueDateFrom: null,
      dueDateTo: null,
      noDueDate: false,
      labelIds: [],
    } satisfies TaskFilters);
  });

  it("exposes only URL read/write surface (no task-list derivations)", () => {
    const { wrapper } = createWrapper("/");
    const { result } = renderHook(() => useTaskFilterControls(), { wrapper });

    expect(Object.keys(result.current).sort()).toEqual([
      "clearFilter",
      "clearFilters",
      "filters",
      "setFilter",
      "setFilters",
    ]);
  });
});

describe("useTaskFilters", () => {
  describe("OR within a dimension (absence cases)", () => {
    const tasks = [
      makeTask({ id: "t-u1", assigneeId: "u1" }),
      makeTask({ id: "t-u2", assigneeId: "u2" }),
      makeTask({ id: "t-unassigned", assigneeId: null }),
    ];

    it("assignee sentinel alone matches only unassigned tasks", () => {
      const { wrapper } = createWrapper("/?assignee=none");
      const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

      expect(ids(result.current.filteredTasks)).toEqual(["t-unassigned"]);
    });

    it("assignee ID + sentinel matches that assignee OR unassigned", () => {
      const { wrapper } = createWrapper("/?assignee=u1,none");
      const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

      expect(ids(result.current.filteredTasks)).toEqual(["t-u1", "t-unassigned"]);
    });

    it("label sentinel matches tasks with zero labels, composing OR with real label IDs", () => {
      const labelTasks = [
        makeTask({ id: "t-l1", labels: [{ id: "l1", name: "Bug", color: "#f00" }] }),
        makeTask({ id: "t-l2", labels: [{ id: "l2", name: "Chore", color: "#0f0" }] }),
        makeTask({ id: "t-bare", labels: [] }),
        makeTask({ id: "t-undef" }),
      ];

      const only = createWrapper("/?label=none");
      const onlyNone = renderHook(() => useTaskFilters(labelTasks), {
        wrapper: only.wrapper,
      });
      expect(ids(onlyNone.result.current.filteredTasks)).toEqual(["t-bare", "t-undef"]);

      const mixed = createWrapper("/?label=l1,none");
      const labelOrNone = renderHook(() => useTaskFilters(labelTasks), {
        wrapper: mixed.wrapper,
      });
      expect(ids(labelOrNone.result.current.filteredTasks)).toEqual(["t-l1", "t-bare", "t-undef"]);
    });

    it("noDueDate alone matches only tasks without a due date", () => {
      const dueTasks = [
        makeTask({ id: "t-due", dueDate: "2026-06-15T00:00:00.000Z" }),
        makeTask({ id: "t-nodue", dueDate: null }),
        makeTask({ id: "t-undef-due" }),
      ];
      const { wrapper } = createWrapper("/?noDueDate=true");
      const { result } = renderHook(() => useTaskFilters(dueTasks), { wrapper });

      expect(ids(result.current.filteredTasks)).toEqual(["t-nodue", "t-undef-due"]);
    });
  });

  describe("due-date dimension: range OR absence", () => {
    const tasks = [
      makeTask({ id: "t-in-range", dueDate: "2026-06-15T00:00:00.000Z" }),
      makeTask({ id: "t-out-of-range", dueDate: "2026-07-15T00:00:00.000Z" }),
      makeTask({ id: "t-no-due" }),
    ];

    it("range + noDueDate passes in-range tasks OR tasks without a due date", () => {
      const { wrapper } = createWrapper(
        "/?dueDateFrom=2026-06-01&dueDateTo=2026-06-30&noDueDate=true"
      );
      const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

      expect(ids(result.current.filteredTasks)).toEqual(["t-in-range", "t-no-due"]);
    });

    it("range alone still excludes tasks without a due date (regression guard)", () => {
      const { wrapper } = createWrapper("/?dueDateFrom=2026-06-01&dueDateTo=2026-06-30");
      const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

      expect(ids(result.current.filteredTasks)).toEqual(["t-in-range"]);
    });
  });

  it("ANDs across dimensions: unassigned AND high priority", () => {
    const tasks = [
      makeTask({ id: "t-unassigned-high", assigneeId: null, priority: "high" }),
      makeTask({ id: "t-unassigned-low", assigneeId: null, priority: "low" }),
      makeTask({ id: "t-assigned-high", assigneeId: "u1", priority: "high" }),
    ];
    const { wrapper } = createWrapper("/?assignee=none&priority=high");
    const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

    expect(ids(result.current.filteredTasks)).toEqual(["t-unassigned-high"]);
  });

  describe("active-filter counting", () => {
    it("counts the due-date trio (from/to/noDueDate) as one dimension", () => {
      const { wrapper } = createWrapper(
        "/?dueDateFrom=2026-06-01&dueDateTo=2026-06-30&noDueDate=true"
      );
      const { result } = renderHook(() => useTaskFilters([]), { wrapper });

      expect(result.current.activeFilterCount).toBe(1);
      expect(result.current.hasActiveFilters).toBe(true);
    });

    it("noDueDate alone activates the due-date dimension", () => {
      const { wrapper } = createWrapper("/?noDueDate=true");
      const { result } = renderHook(() => useTaskFilters([]), { wrapper });

      expect(result.current.activeFilterCount).toBe(1);
      expect(result.current.hasActiveFilters).toBe(true);
    });

    it("counts each dimension once across the board", () => {
      const { wrapper } = createWrapper(
        "/?assignee=u1,none&priority=high,low&completed=false&noDueDate=true&label=none"
      );
      const { result } = renderHook(() => useTaskFilters([]), { wrapper });

      expect(result.current.activeFilterCount).toBe(5);
    });

    it("reports zero with no filter params", () => {
      const { wrapper } = createWrapper("/?view=board");
      const { result } = renderHook(() => useTaskFilters([]), { wrapper });

      expect(result.current.activeFilterCount).toBe(0);
      expect(result.current.hasActiveFilters).toBe(false);
    });
  });

  it("clearFilters resets noDueDate so all tasks reappear", () => {
    const tasks = [
      makeTask({ id: "t-due", dueDate: "2026-06-15T00:00:00.000Z" }),
      makeTask({ id: "t-no-due" }),
    ];
    const { wrapper, search } = createWrapper("/?noDueDate=true");
    const { result } = renderHook(() => useTaskFilters(tasks), { wrapper });

    expect(ids(result.current.filteredTasks)).toEqual(["t-no-due"]);

    act(() => {
      result.current.clearFilters();
    });

    expect(search.current).toBe("");
    expect(result.current.filters.noDueDate).toBe(false);
    expect(ids(result.current.filteredTasks)).toEqual(["t-due", "t-no-due"]);
    expect(result.current.hasActiveFilters).toBe(false);
  });
});
