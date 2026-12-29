import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, type Mock, vi } from "vitest";

import type { TaskGroup } from "@/shared/types/api";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { taskGroupFixture } from "@/web/test-fixtures";

import type { EditDraft } from "./task-drafts";
import type { TaskDetailPropertiesProps } from "./TaskDetailProperties";
import { TaskDetailProperties } from "./TaskDetailProperties";
import type { DraftSlot } from "./use-field-draft";

vi.mock("@/web/components/project/TaskLabelPicker", () => ({ TaskLabelPicker: () => null }));

const GROUPS: TaskGroup[] = [taskGroupFixture({ id: "group-1", name: "To Do", position: "a0" })];

const MEMBERS: WorkspaceMember[] = [
  {
    id: "user-1",
    userId: "user-1",
    role: "admin",
    user: { id: "user-1", name: "Alice", email: "alice@test.com", image: undefined },
  },
];

function makeTask(
  overrides: Partial<TaskDetailPropertiesProps["task"]> = {}
): TaskDetailPropertiesProps["task"] {
  return {
    id: "task-1",
    title: "Report",
    projectId: "proj-1",
    taskGroupId: "group-1",
    priority: "medium",
    assigneeId: null,
    startDate: null,
    dueDate: null,
    recurrenceRule: null,
    labels: [],
    ...overrides,
  };
}

function emptySlot(): DraftSlot {
  let current: EditDraft | null = null;
  return { draft: null, latest: () => current, put: (draft) => (current = draft) };
}

function makeProps(
  taskOverrides: Partial<TaskDetailPropertiesProps["task"]> = {},
  propOverrides: Partial<TaskDetailPropertiesProps> = {}
): TaskDetailPropertiesProps & { onPatch: Mock<TaskDetailPropertiesProps["onPatch"]> } {
  const onPatch = vi.fn<TaskDetailPropertiesProps["onPatch"]>();
  return {
    task: makeTask(taskOverrides),
    taskGroups: GROUPS,
    members: MEMBERS,
    canEdit: true,
    cost: {
      isOpen: false,
      isChanged: false,
      value: "",
      problem: null,
      start: () => {},
      change: () => {},
      cancel: () => {},
      save: () => {},
    },
    dates: { start: emptySlot(), due: emptySlot(), repeatEnd: emptySlot() },
    onMove: () => {},
    onAssign: () => {},
    ...propOverrides,
    onPatch,
  };
}

function getDateInputs(container: HTMLElement): HTMLInputElement[] {
  return Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'));
}

describe("TaskDetailProperties date rows", () => {
  it("always renders both a Start date and a Due date row, even with no dates set", () => {
    const props = makeProps();
    const { container } = render(<TaskDetailProperties {...props} />);

    expect(screen.getByText("Start date")).toBeInTheDocument();
    expect(screen.getByText("Due date")).toBeInTheDocument();
    const inputs = getDateInputs(container);
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toHaveValue("");
    expect(inputs[1]).toHaveValue("");
    expect(screen.queryByText("+ Add start date")).toBeNull();
  });

  it("shows no clear (×) button on an empty row, but does once that row holds a value", () => {
    const empty = makeProps();
    const { unmount } = render(<TaskDetailProperties {...empty} />);
    expect(screen.queryByLabelText("Clear start date")).toBeNull();
    expect(screen.queryByLabelText("Clear due date")).toBeNull();
    unmount();

    const filled = makeProps({
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-20T00:00:00.000Z",
    });
    render(<TaskDetailProperties {...filled} />);
    expect(screen.getByLabelText("Clear start date")).toBeInTheDocument();
    expect(screen.getByLabelText("Clear due date")).toBeInTheDocument();
  });

  it("calls onPatch({ startDate }) when a start date is picked", () => {
    const props = makeProps();
    const { container } = render(<TaskDetailProperties {...props} />);

    const [startInput] = getDateInputs(container);
    fireEvent.change(startInput, { target: { value: "2026-06-15" } });

    expect(props.onPatch).toHaveBeenCalledWith({ startDate: "2026-06-15" });
  });

  it("calls onPatch({ dueDate }) when a due date is picked", () => {
    const props = makeProps();
    const { container } = render(<TaskDetailProperties {...props} />);

    const [, dueInput] = getDateInputs(container);
    fireEvent.change(dueInput, { target: { value: "2026-06-20" } });

    expect(props.onPatch).toHaveBeenCalledWith({ dueDate: "2026-06-20" });
  });

  it("wires native min/max between the two inputs so the browser blocks an inverted range", () => {
    const props = makeProps({
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-20T00:00:00.000Z",
    });
    const { container } = render(<TaskDetailProperties {...props} />);

    const [startInput, dueInput] = getDateInputs(container);
    expect(startInput).toHaveValue("2026-06-10");
    expect(dueInput).toHaveValue("2026-06-20");
    expect(startInput).toHaveAttribute("max", "2026-06-20");
    expect(dueInput).toHaveAttribute("min", "2026-06-10");
  });

  it("renders a start-only task: start filled, due empty, only the start clear button shown", () => {
    const props = makeProps({ startDate: "2026-06-10T00:00:00.000Z", dueDate: null });
    const { container } = render(<TaskDetailProperties {...props} />);

    const [startInput, dueInput] = getDateInputs(container);
    expect(startInput).toHaveValue("2026-06-10");
    expect(dueInput).toHaveValue("");
    expect(startInput.max).toBe("9999-12-31");
    expect(screen.getByLabelText("Clear start date")).toBeInTheDocument();
    expect(screen.queryByLabelText("Clear due date")).toBeNull();
  });

  it("read-only users see disabled inputs and no clear buttons", () => {
    const props = makeProps(
      { startDate: "2026-06-10T00:00:00.000Z", dueDate: "2026-06-20T00:00:00.000Z" },
      { canEdit: false }
    );
    const { container } = render(<TaskDetailProperties {...props} />);

    expect(screen.getByText("Start date")).toBeInTheDocument();
    expect(screen.getByText("Due date")).toBeInTheDocument();
    const [startInput, dueInput] = getDateInputs(container);
    expect(startInput).toBeDisabled();
    expect(dueInput).toBeDisabled();
    expect(screen.queryByLabelText("Clear start date")).toBeNull();
    expect(screen.queryByLabelText("Clear due date")).toBeNull();
  });
});

describe("TaskDetailProperties independent date clearing", () => {
  it("clears only the start date, leaving the due date intact", async () => {
    const props = makeProps({
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-20T00:00:00.000Z",
    });
    render(<TaskDetailProperties {...props} />);

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Clear start date"));

    expect(props.onPatch).toHaveBeenCalledTimes(1);
    expect(props.onPatch).toHaveBeenCalledWith({ startDate: null });
  });

  it("clears only the due date, leaving a surviving start date in place", async () => {
    const props = makeProps({
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-20T00:00:00.000Z",
    });
    render(<TaskDetailProperties {...props} />);

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Clear due date"));

    expect(props.onPatch).toHaveBeenCalledTimes(1);
    expect(props.onPatch).toHaveBeenCalledWith({ dueDate: null });
  });

  it("keeps both rows rendered after clearing one date", async () => {
    const props = makeProps({
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-20T00:00:00.000Z",
    });
    const { container, rerender } = render(<TaskDetailProperties {...props} />);

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Clear due date"));

    rerender(
      <TaskDetailProperties
        {...props}
        task={makeTask({ startDate: "2026-06-10T00:00:00.000Z", dueDate: null })}
      />
    );
    expect(getDateInputs(container)).toHaveLength(2);
    expect(screen.getByText("Start date")).toBeInTheDocument();
    expect(screen.getByText("Due date")).toBeInTheDocument();
    expect(screen.queryByText("+ Add start date")).toBeNull();
  });
});

describe("the task's column", () => {
  it.each([
    ["loading", "Loading…"],
    ["offline", "Not available offline"],
    ["failed", "Couldn’t be loaded"],
  ] as const)("says so instead of naming an unknown column when columns are %s", (state, text) => {
    render(<TaskDetailProperties {...makeProps({}, { taskGroups: state })} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });
});
