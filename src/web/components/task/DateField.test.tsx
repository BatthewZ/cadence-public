import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { DateField } from "./DateField";
import { type DraftSlot } from "./detail/use-field-draft";

const SAVED = "2026-03-08T00:00:00.000Z";
const onSave = vi.fn<ComponentProps<typeof DateField>["onSave"]>();

function renderField(props: Partial<ComponentProps<typeof DateField>> = {}) {
  onSave.mockClear();
  const field = (more: typeof props = {}) => (
    <DateField label="Due date" value={SAVED} onSave={onSave} {...props} {...more} />
  );
  const { rerender } = render(field());
  return {
    input: screen.getByLabelText<HTMLInputElement>("Due date"),
    rerenderWith: (more: typeof props) => rerender(field(more)),
  };
}

function typeKey(input: HTMLInputElement, key: string, value: string) {
  fireEvent.keyDown(input, { key });
  fireEvent.input(input, { target: { value } });
  fireEvent(input, createEvent.change(input));
}

function halfType(input: HTMLInputElement) {
  typeKey(input, "Backspace", "");
  Object.defineProperty(input, "validity", { configurable: true, value: { badInput: true } });
}

it.each(["UTC", "America/New_York", "Australia/Sydney"])("shows the stored day in %s", (zone) => {
  vi.stubEnv("TZ", zone);
  expect(renderField().input).toHaveValue("2026-03-08");
  vi.unstubAllEnvs();
});

it.each([
  ["leaving the field", (input: HTMLElement) => fireEvent.blur(input)],
  ["Enter", (input: HTMLElement) => fireEvent.keyDown(input, { key: "Enter" })],
])("saves a typed date once, on %s", (_, finish) => {
  const { input } = renderField();
  input.focus();
  typeKey(input, "1", "2026-03-01");
  typeKey(input, "5", "2026-03-15");
  typeKey(input, "2", "0002-03-15");
  typeKey(input, "7", "2027-03-15");
  expect(onSave).not.toHaveBeenCalled();
  expect(input).toHaveValue("2027-03-15");

  finish(input);
  expect(onSave).toHaveBeenCalledExactlyOnceWith("2027-03-15");
});

it("saves a date chosen in the picker at once", () => {
  const { input } = renderField();
  fireEvent.input(input, { target: { value: "2026-03-20" } });
  expect(onSave).not.toHaveBeenCalled();
  fireEvent(input, createEvent.change(input));
  expect(onSave).toHaveBeenCalledExactlyOnceWith("2026-03-20");
});

it("keeps what is being typed when a teammate changes the date", () => {
  const { input, rerenderWith } = renderField();
  typeKey(input, "1", "2026-03-15");
  rerenderWith({ value: "2026-05-01T00:00:00.000Z" });
  expect(input).toHaveValue("2026-03-15");
});

it("saves nothing when the date is left as it was", () => {
  const { input } = renderField();
  typeKey(input, "ArrowUp", "2026-03-09");
  typeKey(input, "ArrowDown", "2026-03-08");
  fireEvent.blur(input);
  expect(onSave).not.toHaveBeenCalled();
});

it("saves an emptied field as no date", () => {
  const { input } = renderField();
  typeKey(input, "Delete", "");
  fireEvent.blur(input);
  expect(onSave).toHaveBeenCalledExactlyOnceWith(null);
});

it("Escape puts the saved date back, and only then reaches what is around it", async () => {
  const outer = vi.fn();
  window.addEventListener("keydown", outer);
  const { input } = renderField();
  input.focus();
  typeKey(input, "1", "2026-03-15");
  outer.mockClear();

  await userEvent.keyboard("{Escape}");
  expect(input).toHaveValue("2026-03-08");
  expect(outer).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(outer).toHaveBeenCalledOnce();

  window.removeEventListener("keydown", outer);
  expect(onSave).not.toHaveBeenCalled();
});

it.each([
  ["a half-typed or impossible day", {}, halfType, "Enter a full date that exists, or clear it"],
  [
    "a year still being typed",
    {},
    (input: HTMLInputElement) => typeKey(input, "2", "0202-03-08"),
    /^Enter the year in full, like \d{4}$/,
  ],
  [
    "a day before the earliest allowed",
    { min: "2026-03-05T00:00:00.000Z" },
    (input: HTMLInputElement) => typeKey(input, "1", "2026-03-01"),
    "Choose Mar 5, 2026 or later",
  ],
  [
    "a day after the latest allowed",
    { max: "2026-03-10T00:00:00.000Z" },
    (input: HTMLInputElement) => typeKey(input, "9", "2026-03-19"),
    "Choose Mar 10, 2026 or earlier",
  ],
])("keeps %s in the field and says what to do instead of saving it", (_, props, type, problem) => {
  const { input } = renderField(props);
  type(input);
  const typed = input.value;
  fireEvent.blur(input);
  expect(onSave).not.toHaveBeenCalled();
  expect(input).toHaveValue(typed);
  expect(screen.getByRole("alert")).toHaveTextContent(problem);
  expect(input).toBeInvalid();
});

it("clears the date with one save, even with another date half typed", async () => {
  const { input } = renderField({ clearable: true });
  input.focus();
  typeKey(input, "1", "2026-03-15");
  await userEvent.click(screen.getByRole("button", { name: "Clear due date" }));
  expect(onSave).toHaveBeenCalledExactlyOnceWith(null);
});

it("counts moving to its clear control as staying, but not leaving with Tab", async () => {
  const outside = document.body.appendChild(document.createElement("button"));
  const { input } = renderField({ clearable: true });
  const clear = screen.getByRole("button", { name: "Clear due date" });
  input.focus();
  typeKey(input, "1", "2026-03-15");
  await new Promise((resolve) => setTimeout(resolve, 0));

  act(() => clear.focus());
  expect(onSave).not.toHaveBeenCalled();
  act(() => outside.focus());
  expect(onSave).toHaveBeenCalledExactlyOnceWith("2026-03-15");
  outside.remove();

  onSave.mockClear();
  act(() => input.focus());
  typeKey(input, "2", "2026-03-20");
  fireEvent.keyDown(input, { key: "Tab" });
  act(() => clear.focus());
  expect(onSave).toHaveBeenCalledExactlyOnceWith("2026-03-20");
});

it("offers no clearing when empty or read-only", () => {
  const { rerenderWith } = renderField({ clearable: true, value: null });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  rerenderWith({ value: SAVED, disabled: true });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("keeps its keys from a menu around it, except Escape and Tab", () => {
  const menu = vi.fn<(key: string) => void>();
  render(
    <div onKeyDown={(e) => menu(e.key)}>
      <DateField label="Start date" value={null} onSave={onSave} />
    </div>
  );
  const input = screen.getByLabelText("Start date");
  for (const key of ["1", "ArrowDown", " ", "Tab", "Escape"]) fireEvent.keyDown(input, { key });
  expect(menu.mock.calls).toEqual([["Tab"], ["Escape"]]);
});

describe("a date kept from an earlier visit because it was too early then", () => {
  const openAndClose = (draft: { text: string; base: string }) => {
    onSave.mockClear();
    let held: DraftSlot["draft"] = draft;
    const kept: DraftSlot = { draft, latest: () => held, put: (next) => void (held = next) };
    const { unmount } = render(
      <DateField label="Due date" value={SAVED} onSave={onSave} kept={kept} />
    );
    unmount();
  };

  it("isn't saved over a date someone has set since", () => {
    openAndClose({ text: "2026-03-01", base: "2026-02-20" });
    expect(onSave).not.toHaveBeenCalled();
  });

  it("is saved once it fits, if the stored date is still the one it replaced", () => {
    openAndClose({ text: "2026-03-01", base: "2026-03-08" });
    expect(onSave).toHaveBeenCalledExactlyOnceWith("2026-03-01");
  });
});
