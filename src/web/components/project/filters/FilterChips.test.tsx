import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  FILTER_NONE,
  type TaskFilters,
  type UseTaskFiltersReturn,
} from "@/web/hooks/use-task-filters";
import { labelFixture, projectMemberFixture } from "@/web/test-fixtures";

import { FilterChips } from "./FilterChips";

const emptyFilters: TaskFilters = {
  assigneeIds: [],
  priorities: [],
  completed: null,
  dueDateFrom: null,
  dueDateTo: null,
  noDueDate: false,
  labelIds: [],
};

const members = [projectMemberFixture({ userId: "u1", user: { name: "Alice" } })];

const labels = [labelFixture({ id: "lbl-1", name: "Bug" })];

function makeFiltersReturn(overrides: Partial<TaskFilters> = {}): UseTaskFiltersReturn {
  return {
    filters: { ...emptyFilters, ...overrides },
    setFilter: vi.fn(),
    setFilters: vi.fn(),
    clearFilter: vi.fn(),
    clearFilters: vi.fn(),
    filteredTasks: [],
    activeFilterCount: 0,
    hasActiveFilters: false,
  };
}

function renderChips(filtersReturn: UseTaskFiltersReturn) {
  return render(
    <FilterChips
      filters={filtersReturn.filters}
      members={members}
      labels={labels}
      filtersReturn={filtersReturn}
    />
  );
}

describe("FilterChips absence chips", () => {
  it("renders no absence chips when no absence filters are active", () => {
    renderChips(makeFiltersReturn());

    expect(screen.queryByText("Unassigned")).not.toBeInTheDocument();
    expect(screen.queryByText("No label")).not.toBeInTheDocument();
    expect(screen.queryByText("No due date")).not.toBeInTheDocument();
  });

  describe("Unassigned chip", () => {
    it("renders when the FILTER_NONE sentinel is in assigneeIds", () => {
      renderChips(makeFiltersReturn({ assigneeIds: [FILTER_NONE] }));

      expect(screen.getByText("Unassigned")).toBeInTheDocument();
    });

    it("does not leak the sentinel into the member-name chips", () => {
      renderChips(makeFiltersReturn({ assigneeIds: [FILTER_NONE, "u1"] }));

      expect(screen.getByText("Unassigned")).toBeInTheDocument();
      expect(screen.getByText("Alice")).toBeInTheDocument();
      expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
      expect(screen.queryByText("none")).not.toBeInTheDocument();
    });

    it("remover strips only the sentinel, preserving other assignee ids", async () => {
      const user = userEvent.setup();
      const filtersReturn = makeFiltersReturn({
        assigneeIds: ["u1", FILTER_NONE],
      });
      renderChips(filtersReturn);

      await user.click(screen.getByRole("button", { name: "Remove unassigned filter" }));

      expect(filtersReturn.setFilter).toHaveBeenCalledExactlyOnceWith("assigneeIds", ["u1"]);
    });
  });

  describe("No label chip", () => {
    it("renders when the FILTER_NONE sentinel is in labelIds", () => {
      renderChips(makeFiltersReturn({ labelIds: [FILTER_NONE] }));

      expect(screen.getByText("No label")).toBeInTheDocument();
    });

    it("does not leak the sentinel into the label-name chips", () => {
      renderChips(makeFiltersReturn({ labelIds: [FILTER_NONE, "lbl-1"] }));

      expect(screen.getByText("No label")).toBeInTheDocument();
      expect(screen.getByText("Bug")).toBeInTheDocument();
      expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
      expect(screen.queryByText("none")).not.toBeInTheDocument();
    });

    it("remover strips only the sentinel, preserving other label ids", async () => {
      const user = userEvent.setup();
      const filtersReturn = makeFiltersReturn({
        labelIds: ["lbl-1", FILTER_NONE],
      });
      renderChips(filtersReturn);

      await user.click(screen.getByRole("button", { name: "Remove no label filter" }));

      expect(filtersReturn.setFilter).toHaveBeenCalledExactlyOnceWith("labelIds", ["lbl-1"]);
    });
  });

  describe("No due date chip", () => {
    it("renders when noDueDate is set", () => {
      renderChips(makeFiltersReturn({ noDueDate: true }));

      expect(screen.getByText("No due date")).toBeInTheDocument();
    });

    it("remover clears only the noDueDate dimension", async () => {
      const user = userEvent.setup();
      const filtersReturn = makeFiltersReturn({ noDueDate: true });
      renderChips(filtersReturn);

      await user.click(screen.getByRole("button", { name: "Remove no due date filter" }));

      expect(filtersReturn.clearFilter).toHaveBeenCalledExactlyOnceWith("noDueDate");
      expect(filtersReturn.setFilter).not.toHaveBeenCalled();
    });

    it("preserves an active date range when the no-due-date chip is removed", async () => {
      const user = userEvent.setup();
      const filtersReturn = makeFiltersReturn({
        noDueDate: true,
        dueDateFrom: "2026-06-01",
        dueDateTo: "2026-06-30",
      });
      renderChips(filtersReturn);

      expect(screen.getByText("2026-06-01 — 2026-06-30")).toBeInTheDocument();
      expect(screen.getByText("No due date")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Remove no due date filter" }));

      expect(filtersReturn.clearFilter).toHaveBeenCalledExactlyOnceWith("noDueDate");
      expect(filtersReturn.setFilter).not.toHaveBeenCalled();
    });
  });

  describe("date-range chip", () => {
    it("remover clears from AND to in one batched setFilters call (regression: gate-found clobber bug)", async () => {
      const user = userEvent.setup();
      const filtersReturn = makeFiltersReturn({
        dueDateFrom: "2026-06-01",
        dueDateTo: "2026-06-30",
      });
      renderChips(filtersReturn);

      await user.click(screen.getByRole("button", { name: "Remove due date filter" }));

      expect(filtersReturn.setFilters).toHaveBeenCalledExactlyOnceWith({
        dueDateFrom: null,
        dueDateTo: null,
      });
      expect(filtersReturn.setFilter).not.toHaveBeenCalled();
    });
  });
});
