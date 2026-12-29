import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import { taskFixture } from "@/web/test-fixtures";

import { TaskContextMenuItems } from "./TaskContextMenuItems";

const onDueDateChange = vi.fn();
const task = taskFixture({ dueDate: "2026-03-08T00:00:00.000Z" });

async function openMenuAndTypeDate() {
  onDueDateChange.mockClear();
  render(
    <DropdownMenu>
      <DropdownMenu.Trigger>Task actions</DropdownMenu.Trigger>
      <DropdownMenu.Content>
        <TaskContextMenuItems
          task={task}
          members={[]}
          taskGroups={[]}
          onPriorityChange={() => {}}
          onAssigneeChange={() => {}}
          onMoveToGroup={() => {}}
          onDueDateChange={onDueDateChange}
          onDeleteRequest={() => {}}
        />
      </DropdownMenu.Content>
    </DropdownMenu>
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Task actions" }));
  const field = screen.getByLabelText("Due date");
  await user.click(field);
  fireEvent.keyDown(field, { key: "1" });
  fireEvent.change(field, { target: { value: "2026-03-15" } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { user, field, clear: screen.getByRole("menuitem", { name: "Clear due date" }) };
}

it.each([
  ["a quick press", 0],
  ["a long press", 250],
])("clears the due date with one save after a date was typed, on %s", async (_, pressMs) => {
  const { user, field, clear } = await openMenuAndTypeDate();
  await user.hover(screen.getByRole("menuitem", { name: "Delete task" }));
  await user.hover(clear);
  await user.pointer({ keys: "[MouseLeft>]", target: clear });
  await new Promise((resolve) => setTimeout(resolve, pressMs));
  await user.pointer({ keys: "[/MouseLeft]", target: clear });

  await waitFor(() => expect(field).not.toBeInTheDocument());
  expect(onDueDateChange).toHaveBeenCalledExactlyOnceWith(null);
});

it("saves the typed date once, as the menu closes, when the pointer only passed over Clear", async () => {
  const { user, field, clear } = await openMenuAndTypeDate();
  await user.hover(clear);
  await user.hover(screen.getByRole("menuitem", { name: "Delete task" }));
  expect(onDueDateChange).not.toHaveBeenCalled();
  expect(field).toHaveValue("2026-03-15");
  await user.click(document.body);
  await waitFor(() => expect(field).not.toBeInTheDocument());
  expect(onDueDateChange).toHaveBeenCalledExactlyOnceWith("2026-03-15");
});

it("saves the typed date at once when the field is left with Tab", async () => {
  const { field, clear } = await openMenuAndTypeDate();
  fireEvent.keyDown(field, { key: "Tab" });
  act(() => clear.focus());
  expect(onDueDateChange).toHaveBeenCalledExactlyOnceWith("2026-03-15");
});

it("puts the saved date back on Escape from Clear, and closes on the next", async () => {
  const { user, field, clear } = await openMenuAndTypeDate();
  await user.hover(clear);
  await waitFor(() => expect(clear).toHaveFocus());
  await user.keyboard("{Escape}");
  expect(field).toHaveValue("2026-03-08");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(field).not.toBeInTheDocument());
  expect(onDueDateChange).not.toHaveBeenCalled();
});
