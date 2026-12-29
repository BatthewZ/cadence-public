import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DueDateFilter } from "./DueDateFilter";

const SATURDAY = [2026, 5, 13] as const;
const SUNDAY = [2026, 5, 14] as const;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function pick(name: string) {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const onChange = vi.fn();
  render(<DueDateFilter from={null} to={null} noDueDate={false} onChange={onChange} />);
  await user.click(screen.getByRole("button", { name: "Due date" }));
  await user.click(screen.getByRole("button", { name }));
  return onChange;
}

describe.each([
  { zone: "UTC", juneOffset: 0 },
  { zone: "America/New_York", juneOffset: 240 },
  { zone: "Australia/Sydney", juneOffset: -600 },
])("quick picks in $zone", ({ zone, juneOffset }) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    expect(new Date(...SATURDAY).getTimezoneOffset()).toBe(juneOffset);
  });

  describe.each([
    { moment: "just after midnight", time: [0, 0, 1] },
    { moment: "late in the evening", time: [23, 30, 0] },
  ] as const)("$moment", ({ time }) => {
    it.each([
      { name: "Overdue", range: { from: null, to: "2026-06-12" } },
      { name: "This week", range: { from: "2026-06-13", to: "2026-06-14" } },
      { name: "This month", range: { from: "2026-06-13", to: "2026-06-30" } },
    ])("$name sends the person's own days", async ({ name, range }) => {
      vi.setSystemTime(new Date(...SATURDAY, ...time));
      expect(await pick(name)).toHaveBeenCalledWith(range);
    });
  });

  it("ends this week today on a Sunday", async () => {
    vi.setSystemTime(new Date(...SUNDAY, 12));
    expect(await pick("This week")).toHaveBeenCalledWith({ from: "2026-06-14", to: "2026-06-14" });
  });
});

describe("typing a date", () => {
  const onChange = vi.fn();

  function Filter() {
    const [value, setValue] = useState({
      from: "2026-03-08" as string | null,
      to: null as string | null,
      noDueDate: false,
    });
    const change: ComponentProps<typeof DueDateFilter>["onChange"] = (patch) => {
      onChange(patch);
      setValue((current) => ({ ...current, ...patch }));
    };
    return <DueDateFilter {...value} onChange={change} />;
  }

  function typeKey(input: HTMLInputElement, key: string, value: string) {
    fireEvent.keyDown(input, { key });
    fireEvent.input(input, { target: { value } });
    fireEvent(input, createEvent.change(input));
  }

  async function openFilter() {
    onChange.mockClear();
    const user = userEvent.setup();
    render(<Filter />);
    await user.click(screen.getByRole("button", { name: "Due date" }));
    return user;
  }

  it.each([
    { label: "From", key: "from" },
    { label: "To", key: "to" },
  ])("filters by the finished $label date, not by each key", async ({ label, key }) => {
    await openFilter();
    const input = screen.getByLabelText<HTMLInputElement>(label);
    input.focus();
    typeKey(input, "2", "0002-03-15");
    typeKey(input, "7", "2027-03-15");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ [key]: "2027-03-15" });
    expect(input).toHaveValue("2027-03-15");
  });

  it.each(["Clear dates", "This week"])(
    "%s replaces a date left half typed, and its warning",
    async (button) => {
      const user = await openFilter();
      const input = screen.getByLabelText<HTMLInputElement>("From");
      typeKey(input, "2", "0202-03-08");
      fireEvent.blur(input);
      expect(screen.getByRole("alert")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: button }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByLabelText<HTMLInputElement>("From").value).not.toBe("0202-03-08");
    }
  );
});
