import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { DueDatePopover } from "./DueDatePopover";

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(["UTC", "America/New_York", "Australia/Sydney"])(
  "shows and edits the stored day in %s",
  async (zone) => {
    vi.stubEnv("TZ", zone);
    render(<DueDatePopover onSelect={vi.fn()} currentDate="2026-03-08T00:00:00.000Z" />);

    await userEvent.click(screen.getByRole("button", { name: "Mar 8" }));

    expect(screen.getByDisplayValue("2026-03-08")).toBeInTheDocument();
  }
);

it.each([
  ["a quick press", 0],
  ["a press longer than the closing animation", 250],
])("clears with one selection after a date was typed, on %s", async (_, pressMs) => {
  const onSelect = vi.fn();
  render(<DueDatePopover onSelect={onSelect} />);
  await userEvent.click(screen.getByRole("button", { name: "Due date" }));
  const field = screen.getByLabelText("Due date");
  await userEvent.click(field);
  fireEvent.keyDown(field, { key: "1" });
  fireEvent.change(field, { target: { value: "2026-03-15" } });

  const target = screen.getByRole("button", { name: "Clear due date" });
  const user = userEvent.setup();
  await user.pointer({ keys: "[MouseLeft>]", target });
  await new Promise((resolve) => setTimeout(resolve, pressMs));
  await user.pointer({ keys: "[/MouseLeft]", target });

  await waitFor(() => expect(field).not.toBeInTheDocument());
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
});

it("stays open while a date is typed, then selects it once and closes", async () => {
  const onSelect = vi.fn();
  render(<DueDatePopover onSelect={onSelect} currentDate="2026-03-08T00:00:00.000Z" />);
  await userEvent.click(screen.getByRole("button", { name: "Mar 8" }));

  const field = screen.getByLabelText("Due date");
  for (const value of ["2026-03-01", "2026-03-15"]) {
    fireEvent.keyDown(field, { key: "1" });
    fireEvent.change(field, { target: { value } });
  }
  expect(onSelect).not.toHaveBeenCalled();
  expect(field).toHaveValue("2026-03-15");

  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("2026-03-15");
  await waitFor(() => expect(field).not.toBeInTheDocument());
});
