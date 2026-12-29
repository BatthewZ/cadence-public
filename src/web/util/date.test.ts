import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CalendarDay, toCalendarDay } from "@/shared/lib/calendar-day";

import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  formatDay,
  formatDueDate,
  isDueToday,
  isOverdue,
} from "./date";

function day(value: string): CalendarDay {
  const result = toCalendarDay(value);
  if (!result) throw new Error(`${value} should be a calendar day`);
  return result;
}

const YESTERDAY = "2026-03-07";
const TODAY = "2026-03-08";
const TOMORROW = "2026-03-09";

const MOMENTS = [
  { moment: "just after local midnight", time: [0, 0, 1] },
  { moment: "just before local midnight", time: [23, 59, 59] },
] as const;

const FORMS = [
  { form: "an API timestamp", of: (value: string) => `${value}T00:00:00.000Z` },
  { form: "an unsent edit", of: (value: string) => value },
];

const CASES = MOMENTS.flatMap((m) => FORMS.map((f) => ({ ...m, ...f })));

describe.each([
  { zone: "UTC", januaryOffset: 0 },
  { zone: "America/New_York", januaryOffset: 300 },
  { zone: "Australia/Sydney", januaryOffset: -660 },
])("in $zone", ({ zone, januaryOffset }) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers();
    expect(new Date("2026-01-15T00:00:00.000Z").getTimezoneOffset()).toBe(januaryOffset);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe.each(CASES)("$moment, with $form", ({ time, of }) => {
    beforeEach(() => {
      vi.setSystemTime(new Date(2026, 2, 8, ...time));
    });

    it("calls only days before the person's today overdue", () => {
      expect([YESTERDAY, TODAY, TOMORROW].map((d) => isOverdue({ dueDate: of(d) }))).toEqual([
        true,
        false,
        false,
      ]);
    });

    it("calls only the person's today due today", () => {
      expect([YESTERDAY, TODAY, TOMORROW].map((d) => isDueToday(of(d)))).toEqual([
        false,
        true,
        false,
      ]);
    });

    it("describes the day relative to the person's today", () => {
      const labels = [YESTERDAY, TODAY, TOMORROW, "2026-03-15", "2026-03-16"].map((d) =>
        formatDueDate({ dueDate: of(d) })
      );
      expect(labels).toEqual(["1d overdue", "Today", "Tomorrow", "Sun, Mar 15", "Mar 16"]);
    });

    it("shows the stored day", () => {
      expect(formatDay(of("2026-03-01"), { month: "short", day: "numeric" })).toBe("Mar 1");
    });
  });

  it("does calendar arithmetic across daylight-saving changes", () => {
    expect(addDays(day("2026-03-07"), 2)).toBe("2026-03-09");
    expect(addDays(day("2026-04-06"), -2)).toBe("2026-04-04");
    expect(addDays(day("2026-12-31"), 1)).toBe("2027-01-01");
  });

  it("ends a week on its Sunday", () => {
    expect(endOfWeek(day("2026-03-02"))).toBe("2026-03-08");
    expect(endOfWeek(day("2026-03-07"))).toBe("2026-03-08");
    expect(endOfWeek(day("2026-03-08"))).toBe("2026-03-08");
  });

  it("ends a month on its last day", () => {
    expect(endOfMonth(day("2026-02-01"))).toBe("2026-02-28");
    expect(endOfMonth(day("2028-02-29"))).toBe("2028-02-29");
    expect(endOfMonth(day("2026-12-31"))).toBe("2026-12-31");
  });
});

describe("completed tasks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 8, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("are never overdue and show their date instead", () => {
    const task = { dueDate: `${YESTERDAY}T00:00:00.000Z`, completed: true };
    expect(isOverdue(task)).toBe(false);
    expect(formatDueDate(task)).toBe("Mar 7");
  });
});

describe.each([null, undefined, "", "soon", "2026-02-30"])("with the due date %j", (dueDate) => {
  it("behaves as a task without one", () => {
    expect(isOverdue({ dueDate })).toBe(false);
    expect(isDueToday(dueDate)).toBe(false);
    expect(formatDueDate({ dueDate })).toBe("");
    expect(formatDay(dueDate)).toBeNull();
  });
});

describe("addMonths", () => {
  it("clamps Jan 31 + 1 month to Feb 28 in a non-leap year", () => {
    const result = addMonths(new Date(2026, 0, 31), 1);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2026, 1, 28]);
  });

  it("clamps Jan 31 + 1 month to Feb 29 in a leap year", () => {
    const result = addMonths(new Date(2028, 0, 31), 1);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2028, 1, 29]);
  });

  it("rolls Dec + 1 month into January of the next year", () => {
    const result = addMonths(new Date(2026, 11, 15), 1);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2027, 0, 15]);
  });

  it("rolls Jan - 1 month into December of the previous year", () => {
    const result = addMonths(new Date(2026, 0, 15), -1);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2025, 11, 15]);
  });

  it("clamps when stepping backwards (Mar 31 - 1 month = Feb 28)", () => {
    const result = addMonths(new Date(2026, 2, 31), -1);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2026, 1, 28]);
  });

  it("preserves time-of-day and does not mutate its input", () => {
    const input = new Date(2026, 0, 31, 15, 30, 45, 123);
    const before = input.getTime();
    const result = addMonths(input, 1);
    expect(input.getTime()).toBe(before);
    expect([
      result.getHours(),
      result.getMinutes(),
      result.getSeconds(),
      result.getMilliseconds(),
    ]).toEqual([15, 30, 45, 123]);
  });

  it("returns the same calendar date for n = 0", () => {
    const result = addMonths(new Date(2026, 5, 11), 0);
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2026, 5, 11]);
  });

  it("steps every month of a year exactly once when navigating from a month-end anchor", () => {
    let cursor = new Date(2026, 0, 31);
    const visited: number[] = [cursor.getMonth()];
    for (let i = 0; i < 11; i++) {
      cursor = addMonths(cursor, 1);
      visited.push(cursor.getMonth());
    }
    expect(visited).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});
