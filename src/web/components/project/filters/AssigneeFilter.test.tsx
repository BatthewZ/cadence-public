import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ProjectMember } from "@/shared/types/api";
import {
  FILTER_NONE,
  type TaskFilters,
  type UseTaskFiltersReturn,
} from "@/web/hooks/use-task-filters";
import { projectMemberFixture } from "@/web/test-fixtures";

import { AssigneeFilter } from "./AssigneeFilter";

function makeMembers(): ProjectMember[] {
  return ["Alice Anders", "Bob Brown", "Cara Cole", "Dan Drake", "Eve Ember", "Finn Frost"].map(
    (name, i) =>
      projectMemberFixture({
        id: `m${i + 1}`,
        userId: `u${i + 1}`,
        user: { name, email: `${name.split(" ")[0].toLowerCase()}@example.com` },
      })
  );
}

function makeFiltersReturn(overrides: Partial<TaskFilters> = {}): UseTaskFiltersReturn {
  const filters: TaskFilters = {
    assigneeIds: [],
    priorities: [],
    completed: null,
    dueDateFrom: null,
    dueDateTo: null,
    noDueDate: false,
    labelIds: [],
    ...overrides,
  };
  return {
    filters,
    setFilter: vi.fn(),
    setFilters: vi.fn(),
    clearFilter: vi.fn(),
    clearFilters: vi.fn(),
    filteredTasks: [],
    activeFilterCount: 0,
    hasActiveFilters: false,
  };
}

async function renderOpen(filtersReturn: UseTaskFiltersReturn) {
  const user = userEvent.setup();
  render(<AssigneeFilter members={makeMembers()} filtersReturn={filtersReturn} />);
  await user.click(screen.getByRole("button", { name: /assigned to/i }));
  await screen.findByText("Filter by person");
  return user;
}

describe("AssigneeFilter — pinned Unassigned option", () => {
  it("renders the Unassigned option above the member list", async () => {
    await renderOpen(makeFiltersReturn());

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes[0]).toHaveAccessibleName("Unassigned");

    const unassigned = screen.getByRole("checkbox", { name: "Unassigned" });
    const firstMember = screen.getByRole("checkbox", { name: "Alice Anders" });
    expect(
      unassigned.compareDocumentPosition(firstMember) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("stays visible when the search query matches no member", async () => {
    const user = await renderOpen(makeFiltersReturn());

    await user.type(screen.getByRole("searchbox"), "zzz-no-such-member");

    expect(screen.getByText("No members found")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Alice Anders" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Unassigned" })).toBeInTheDocument();
  });

  it("toggling on XORs FILTER_NONE into assigneeIds via setFilter", async () => {
    const filtersReturn = makeFiltersReturn({ assigneeIds: ["u1"] });
    const user = await renderOpen(filtersReturn);

    await user.click(screen.getByRole("checkbox", { name: "Unassigned" }));

    expect(filtersReturn.setFilter).toHaveBeenCalledExactlyOnceWith("assigneeIds", [
      "u1",
      FILTER_NONE,
    ]);
  });

  it("toggling off XORs FILTER_NONE out of assigneeIds via setFilter", async () => {
    const filtersReturn = makeFiltersReturn({
      assigneeIds: ["u1", FILTER_NONE],
    });
    const user = await renderOpen(filtersReturn);

    const unassigned = screen.getByRole("checkbox", { name: "Unassigned" });
    expect(unassigned).toBeChecked();

    await user.click(unassigned);

    expect(filtersReturn.setFilter).toHaveBeenCalledExactlyOnceWith("assigneeIds", ["u1"]);
  });

  it("counts FILTER_NONE in the trigger badge like any member selection", () => {
    render(
      <AssigneeFilter
        members={makeMembers()}
        filtersReturn={makeFiltersReturn({ assigneeIds: ["u1", FILTER_NONE] })}
      />
    );

    const trigger = screen.getByRole("button", { name: /assigned to/i });
    expect(within(trigger).getByText("2")).toBeInTheDocument();
    expect(trigger).toHaveClass("task-filter-bar__trigger--active");
  });
});
