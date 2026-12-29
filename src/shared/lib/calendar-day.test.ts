import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CalendarDay,
  calendarDayToLocalDate,
  daysBetween,
  localToday,
  startOfUtcDay,
  toCalendarDay,
  utcToday,
} from "./calendar-day";

function day(value: string): CalendarDay {
  const result = toCalendarDay(value);
  if (!result) throw new Error(`${value} should be a calendar day`);
  return result;
}

const ZONES = [
  { zone: "UTC", januaryOffset: 0 },
  { zone: "America/New_York", januaryOffset: 300 },
  { zone: "Australia/Sydney", januaryOffset: -660 },
  { zone: "Pacific/Kiritimati", januaryOffset: -840 },
  { zone: "Pacific/Pago_Pago", januaryOffset: 660 },
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(ZONES)("in $zone", ({ zone, januaryOffset }) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
    expect(new Date("2026-01-15T00:00:00.000Z").getTimezoneOffset()).toBe(januaryOffset);
  });

  it("reads the stored day from an API timestamp and a bare date alike", () => {
    expect(toCalendarDay("2026-03-08T00:00:00.000Z")).toBe("2026-03-08");
    expect(toCalendarDay("2026-03-08")).toBe("2026-03-08");
  });

  it("reads the UTC day of a timestamp just before and at midnight", () => {
    expect(toCalendarDay("2026-03-07T23:59:59.999Z")).toBe("2026-03-07");
    expect(toCalendarDay("2026-03-08T00:00:00Z")).toBe("2026-03-08");
  });

  it("says today is the person's day just before and at their midnight", () => {
    expect(localToday(new Date(2026, 2, 7, 23, 59, 59, 999))).toBe("2026-03-07");
    expect(localToday(new Date(2026, 2, 8, 0, 0, 0))).toBe("2026-03-08");
  });

  it("says the server's today is the UTC day just before and at UTC midnight", () => {
    expect(utcToday(new Date("2026-03-07T23:59:59.999Z"))).toBe("2026-03-07");
    expect(utcToday(new Date("2026-03-08T00:00:00.000Z"))).toBe("2026-03-08");
  });

  it("starts the UTC day at UTC midnight", () => {
    expect(startOfUtcDay(new Date("2026-03-08T23:59:59.999Z")).toISOString()).toBe(
      "2026-03-08T00:00:00.000Z"
    );
    expect(startOfUtcDay(new Date("2026-03-08T00:00:00.000Z")).toISOString()).toBe(
      "2026-03-08T00:00:00.000Z"
    );
  });

  it("counts whole days across both daylight-saving changes", () => {
    const days = (from: string, to: string) => daysBetween(day(from), day(to));
    expect(days("2026-03-07", "2026-03-09")).toBe(2);
    expect(days("2026-10-31", "2026-11-02")).toBe(2);
    expect(days("2026-04-04", "2026-04-06")).toBe(2);
    expect(days("2026-10-03", "2026-10-05")).toBe(2);
    expect(days("2026-12-31", "2027-01-01")).toBe(1);
    expect(days("2026-03-09", "2026-03-07")).toBe(-2);
    expect(days("2026-03-08", "2026-03-08")).toBe(0);
  });

  it("gives local midnight of the same day, daylight-saving days included", () => {
    for (const value of ["2026-03-08", "2026-11-01", "2026-04-05", "2026-10-04", "0002-01-01"]) {
      const date = calendarDayToLocalDate(day(value));
      expect(localToday(date)).toBe(value);
      expect([date.getHours(), date.getMinutes(), date.getMilliseconds()]).toEqual([0, 0, 0]);
    }
  });
});

it("tells the person's day from the server's when they differ", () => {
  const instant = new Date("2026-01-15T02:00:00.000Z");
  vi.stubEnv("TZ", "America/New_York");
  expect([localToday(instant), utcToday(instant)]).toEqual(["2026-01-14", "2026-01-15"]);
  vi.stubEnv("TZ", "Australia/Sydney");
  const evening = new Date("2026-01-15T20:00:00.000Z");
  expect([localToday(evening), utcToday(evening)]).toEqual(["2026-01-16", "2026-01-15"]);
});

it("keeps the right day where local midnight does not exist", () => {
  vi.stubEnv("TZ", "America/Santiago");
  const date = calendarDayToLocalDate(day("2026-09-06"));
  expect(date.getHours()).toBe(1);
  expect(localToday(date)).toBe("2026-09-06");
});

it.each([
  "",
  "today",
  "2026-3-8",
  "2026-02-29",
  "2026-13-01",
  "2026-03-08T00:00:00",
  "2026-03-08T00:00:00.000+10:00",
  "2026-03-08T25:00:00.000Z",
  "2026-03-08 ",
  "2026-03-08\n",
  "Sun Mar 08 2026",
  "20260-03-08",
  "+010000-01-01T11:00:00.000Z",
  "-000001-12-31T00:00:00.000Z",
  null,
  undefined,
])("has no calendar day for %j", (value) => {
  expect(toCalendarDay(value)).toBeNull();
});

it("accepts a leap day", () => {
  expect(toCalendarDay("2028-02-29T00:00:00.000Z")).toBe("2028-02-29");
});
