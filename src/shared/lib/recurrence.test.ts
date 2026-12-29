import { describe, expect, it } from "vitest";

import type { RecurrenceRule } from "@/shared/types/recurrence";

import { computeNextDueDate, computeNextStartDate, formatRecurrenceRule } from "./recurrence";

function utc(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmt(date: Date | null): string | null {
  if (!date) return null;
  return date.toISOString().slice(0, 10);
}

describe("computeNextDueDate", () => {
  describe("daily frequency", () => {
    it("interval=1 advances by one day", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-11");
    });

    it("interval=3 advances by three days", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 3 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-13");
    });

    it("late completion uses completionDate as anchor", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-12"), rule);
      expect(fmt(result)).toBe("2025-03-13");
    });

    it("crosses month boundary", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-01-31"), utc("2025-01-31"), rule);
      expect(fmt(result)).toBe("2025-02-01");
    });

    it("crosses year boundary", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 2 };
      const result = computeNextDueDate(utc("2025-12-31"), utc("2025-12-31"), rule);
      expect(fmt(result)).toBe("2026-01-02");
    });
  });

  describe("weekly frequency (no daysOfWeek)", () => {
    it("interval=1 advances by 7 days", () => {
      const rule: RecurrenceRule = { frequency: "weekly", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("interval=2 advances by 14 days", () => {
      const rule: RecurrenceRule = { frequency: "weekly", interval: 2 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-24");
    });

    it("late completion uses completionDate", () => {
      const rule: RecurrenceRule = { frequency: "weekly", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-12"), rule);
      expect(fmt(result)).toBe("2025-03-19");
    });
  });

  describe("weekly frequency (with daysOfWeek)", () => {
    it("single day: finds next occurrence in next week", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("single day later in same week", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [5],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-14");
    });

    it("multiple days: picks next matching day", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1, 3, 5],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-12");
    });

    it("multiple days: wraps to next week when past all days", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1, 3],
      };
      const result = computeNextDueDate(utc("2025-03-14"), utc("2025-03-14"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("interval=2: skips a week", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 2,
        daysOfWeek: [1],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-24");
    });

    it("late completion finds next matching day after anchor", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-12"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("late completion with multiple days picks first valid after anchor", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1, 5],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-12"), rule);
      expect(fmt(result)).toBe("2025-03-14");
    });

    it("weekend days: Saturday and Sunday", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [0, 6],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-15");
    });
  });

  describe("monthly frequency (dayOfMonth)", () => {
    it("normal month advance", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 15,
      };
      const result = computeNextDueDate(utc("2025-03-15"), utc("2025-03-15"), rule);
      expect(fmt(result)).toBe("2025-04-15");
    });

    it("interval=2 advances by 2 months", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 2,
        dayOfMonth: 10,
      };
      const result = computeNextDueDate(utc("2025-01-10"), utc("2025-01-10"), rule);
      expect(fmt(result)).toBe("2025-03-10");
    });

    it("end-of-month clamping: Jan 31 → Feb 28 (non-leap)", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 31,
      };
      const result = computeNextDueDate(utc("2025-01-31"), utc("2025-01-31"), rule);
      expect(fmt(result)).toBe("2025-02-28");
    });

    it("end-of-month clamping: Jan 31 → Feb 29 (leap year)", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 31,
      };
      const result = computeNextDueDate(utc("2024-01-31"), utc("2024-01-31"), rule);
      expect(fmt(result)).toBe("2024-02-29");
    });

    it("day 30 in February clamps to 28 (non-leap)", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 30,
      };
      const result = computeNextDueDate(utc("2025-01-30"), utc("2025-01-30"), rule);
      expect(fmt(result)).toBe("2025-02-28");
    });

    it("day 31 in April clamps to 30", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 31,
      };
      const result = computeNextDueDate(utc("2025-03-31"), utc("2025-03-31"), rule);
      expect(fmt(result)).toBe("2025-04-30");
    });

    it("crosses year boundary", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 15,
      };
      const result = computeNextDueDate(utc("2025-12-15"), utc("2025-12-15"), rule);
      expect(fmt(result)).toBe("2026-01-15");
    });
  });

  describe("monthly frequency (nthWeekday)", () => {
    it("1st Monday of the month", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 1, day: 1 },
      };
      const result = computeNextDueDate(utc("2025-03-03"), utc("2025-03-03"), rule);
      expect(fmt(result)).toBe("2025-04-07");
    });

    it("2nd Tuesday of the month", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 2, day: 2 },
      };
      const result = computeNextDueDate(utc("2025-03-11"), utc("2025-03-11"), rule);
      expect(fmt(result)).toBe("2025-04-08");
    });

    it("3rd Friday of the month", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 3, day: 5 },
      };
      const result = computeNextDueDate(utc("2025-03-21"), utc("2025-03-21"), rule);
      expect(fmt(result)).toBe("2025-04-18");
    });

    it("5th Monday falls back to last Monday when 5th doesn't exist", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 5, day: 1 },
      };
      const result = computeNextDueDate(utc("2025-03-31"), utc("2025-03-31"), rule);
      expect(fmt(result)).toBe("2025-04-28");
    });

    it("5th Monday exists in a month that has 5 Mondays", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 5, day: 1 },
      };
      const result = computeNextDueDate(utc("2025-02-24"), utc("2025-02-24"), rule);
      expect(fmt(result)).toBe("2025-03-31");
    });

    it("interval=2 advances by 2 months", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 2,
        nthWeekday: { n: 1, day: 1 },
      };
      const result = computeNextDueDate(utc("2025-01-06"), utc("2025-01-06"), rule);
      expect(fmt(result)).toBe("2025-03-03");
    });

    it("4th Thursday (Thanksgiving-style)", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 4, day: 4 },
      };
      const result = computeNextDueDate(utc("2025-10-23"), utc("2025-10-23"), rule);
      expect(fmt(result)).toBe("2025-11-27");
    });
  });

  describe("monthly frequency (plain - no dayOfMonth, no nthWeekday)", () => {
    it("advances by interval months keeping same day", () => {
      const rule: RecurrenceRule = { frequency: "monthly", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-15"), utc("2025-03-15"), rule);
      expect(fmt(result)).toBe("2025-04-15");
    });

    it("clamps day to end-of-month when target month is shorter", () => {
      const rule: RecurrenceRule = { frequency: "monthly", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-31"), utc("2025-03-31"), rule);
      expect(fmt(result)).toBe("2025-04-30");
    });

    it("interval=3 advances by 3 months", () => {
      const rule: RecurrenceRule = { frequency: "monthly", interval: 3 };
      const result = computeNextDueDate(utc("2025-01-15"), utc("2025-01-15"), rule);
      expect(fmt(result)).toBe("2025-04-15");
    });
  });

  describe("yearly frequency", () => {
    it("interval=1 advances by one year", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 1 };
      const result = computeNextDueDate(utc("2025-06-15"), utc("2025-06-15"), rule);
      expect(fmt(result)).toBe("2026-06-15");
    });

    it("interval=2 advances by two years", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 2 };
      const result = computeNextDueDate(utc("2025-06-15"), utc("2025-06-15"), rule);
      expect(fmt(result)).toBe("2027-06-15");
    });

    it("Feb 29 in leap year → Feb 28 in non-leap year", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 1 };
      const result = computeNextDueDate(utc("2024-02-29"), utc("2024-02-29"), rule);
      expect(fmt(result)).toBe("2025-02-28");
    });

    it("Feb 29 to Feb 29 when next year is also a leap year (interval=4)", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 4 };
      const result = computeNextDueDate(utc("2024-02-29"), utc("2024-02-29"), rule);
      expect(fmt(result)).toBe("2028-02-29");
    });

    it("crosses decade boundary", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 1 };
      const result = computeNextDueDate(utc("2029-07-04"), utc("2029-07-04"), rule);
      expect(fmt(result)).toBe("2030-07-04");
    });
  });

  describe("end date", () => {
    it("returns the date when computed date is before endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "daily",
        interval: 1,
        endDate: "2025-03-20",
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-11");
    });

    it("returns null when computed date is after endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "daily",
        interval: 1,
        endDate: "2025-03-11",
      };
      const result = computeNextDueDate(utc("2025-03-11"), utc("2025-03-11"), rule);
      expect(result).toBeNull();
    });

    it("returns null when computed date falls on exact endDate (exclusive)", () => {
      const rule: RecurrenceRule = {
        frequency: "daily",
        interval: 1,
        endDate: "2025-03-12",
      };
      const result = computeNextDueDate(utc("2025-03-11"), utc("2025-03-11"), rule);
      expect(result).toBeNull();
    });

    it("works with weekly frequency and endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        endDate: "2025-03-20",
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("weekly frequency returns null when next occurrence exceeds endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        endDate: "2025-03-15",
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(result).toBeNull();
    });

    it("monthly frequency respects endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 15,
        endDate: "2025-04-14",
      };
      const result = computeNextDueDate(utc("2025-03-15"), utc("2025-03-15"), rule);
      expect(result).toBeNull();
    });

    it("yearly frequency respects endDate", () => {
      const rule: RecurrenceRule = {
        frequency: "yearly",
        interval: 1,
        endDate: "2026-01-01",
      };
      const result = computeNextDueDate(utc("2025-06-15"), utc("2025-06-15"), rule);
      expect(result).toBeNull();
    });
  });

  describe("late completion anchoring", () => {
    it("daily: late completion skips forward", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-15"), rule);
      expect(fmt(result)).toBe("2025-03-16");
    });

    it("weekly: late completion skips forward past missed week", () => {
      const rule: RecurrenceRule = { frequency: "weekly", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-19"), rule);
      expect(fmt(result)).toBe("2025-03-26");
    });

    it("weekly with daysOfWeek: late completion finds next valid day", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-12"), rule);
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("monthly: late completion pushes anchor forward", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        dayOfMonth: 1,
      };
      const result = computeNextDueDate(utc("2025-03-01"), utc("2025-03-20"), rule);
      expect(fmt(result)).toBe("2025-04-01");
    });

    it("yearly: very late completion", () => {
      const rule: RecurrenceRule = { frequency: "yearly", interval: 1 };
      const result = computeNextDueDate(utc("2025-01-01"), utc("2025-06-15"), rule);
      expect(fmt(result)).toBe("2026-06-15");
    });

    it("on-time completion uses dueDate as anchor", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(fmt(result)).toBe("2025-03-11");
    });

    it("early completion still uses dueDate as anchor", () => {
      const rule: RecurrenceRule = { frequency: "daily", interval: 1 };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-08"), rule);
      expect(fmt(result)).toBe("2025-03-11");
    });
  });

  describe("result is strictly after anchor", () => {
    it("weekly daysOfWeek: anchor day matches rule day but result is in the future", () => {
      const rule: RecurrenceRule = {
        frequency: "weekly",
        interval: 1,
        daysOfWeek: [1],
      };
      const result = computeNextDueDate(utc("2025-03-10"), utc("2025-03-10"), rule);
      expect(result!.getTime()).toBeGreaterThan(utc("2025-03-10").getTime());
      expect(fmt(result)).toBe("2025-03-17");
    });

    it("monthly nthWeekday: computed date in target month is before anchor", () => {
      const rule: RecurrenceRule = {
        frequency: "monthly",
        interval: 1,
        nthWeekday: { n: 1, day: 1 },
      };
      const result = computeNextDueDate(utc("2025-03-28"), utc("2025-03-28"), rule);
      expect(result!.getTime()).toBeGreaterThan(utc("2025-03-28").getTime());
      expect(fmt(result)).toBe("2025-04-07");
    });
  });
});

describe("computeNextStartDate", () => {
  it("3-day span with weekly recurrence: next start = next due − 3 days", () => {
    const prevStart = utc("2025-03-07");
    const prevDue = utc("2025-03-10");
    const rule: RecurrenceRule = { frequency: "weekly", interval: 1 };
    const nextDue = computeNextDueDate(prevDue, prevDue, rule);
    expect(fmt(nextDue)).toBe("2025-03-17");

    const nextStart = computeNextStartDate(nextDue!, prevStart, prevDue);
    expect(fmt(nextStart)).toBe("2025-03-14");
  });

  it("zero-duration span (start === due): next start equals next due", () => {
    const sameDay = utc("2025-03-10");
    const nextDue = utc("2025-03-17");

    const nextStart = computeNextStartDate(nextDue, sameDay, sameDay);
    expect(fmt(nextStart)).toBe("2025-03-17");
    expect(nextStart.getTime()).toBe(nextDue.getTime());
  });

  it("month-boundary span: start Jan 30 → due Feb 2 keeps a 3-day span", () => {
    const prevStart = utc("2025-01-30");
    const prevDue = utc("2025-02-02");
    const rule: RecurrenceRule = { frequency: "monthly", interval: 1, dayOfMonth: 2 };
    const nextDue = computeNextDueDate(prevDue, prevDue, rule);
    expect(fmt(nextDue)).toBe("2025-03-02");

    const nextStart = computeNextStartDate(nextDue!, prevStart, prevDue);
    expect(fmt(nextStart)).toBe("2025-02-27");
  });

  it("year-boundary subtraction: next start rolls back into the previous year", () => {
    const nextStart = computeNextStartDate(utc("2026-01-02"), utc("2025-12-22"), utc("2025-12-27"));
    expect(fmt(nextStart)).toBe("2025-12-28");
  });

  describe("DST windows (UTC math is drift-free)", () => {
    it("span straddling US spring-forward (2025-03-09) stays exactly 3 days", () => {
      const prevStart = utc("2025-03-08");
      const prevDue = utc("2025-03-11");
      expect(prevDue.getTime() - prevStart.getTime()).toBe(3 * 86_400_000);

      const nextStart = computeNextStartDate(utc("2025-03-18"), prevStart, prevDue);
      expect(fmt(nextStart)).toBe("2025-03-15");
    });

    it("span straddling US fall-back (2025-11-02) stays exactly 3 days", () => {
      const prevStart = utc("2025-11-01");
      const prevDue = utc("2025-11-04");
      expect(prevDue.getTime() - prevStart.getTime()).toBe(3 * 86_400_000);

      const nextStart = computeNextStartDate(utc("2025-11-11"), prevStart, prevDue);
      expect(fmt(nextStart)).toBe("2025-11-08");
    });

    it("next due itself inside a DST window subtracts whole UTC days", () => {
      const nextStart = computeNextStartDate(
        utc("2025-03-31"),
        utc("2025-03-24"),
        utc("2025-03-26")
      );
      expect(fmt(nextStart)).toBe("2025-03-29");
    });
  });
});

describe("formatRecurrenceRule", () => {
  describe("daily", () => {
    it('formats interval=1 as "Every day"', () => {
      expect(formatRecurrenceRule({ frequency: "daily", interval: 1 })).toBe("Every day");
    });

    it('formats interval=2 as "Every 2 days"', () => {
      expect(formatRecurrenceRule({ frequency: "daily", interval: 2 })).toBe("Every 2 days");
    });

    it('formats interval=7 as "Every 7 days"', () => {
      expect(formatRecurrenceRule({ frequency: "daily", interval: 7 })).toBe("Every 7 days");
    });
  });

  describe("weekly", () => {
    it('formats interval=1 with no days as "Every week"', () => {
      expect(formatRecurrenceRule({ frequency: "weekly", interval: 1 })).toBe("Every week");
    });

    it('formats interval=2 with no days as "Every 2 weeks"', () => {
      expect(formatRecurrenceRule({ frequency: "weekly", interval: 2 })).toBe("Every 2 weeks");
    });

    it("formats single day", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 1,
          daysOfWeek: [1],
        })
      ).toBe("Every week on Mon");
    });

    it("formats multiple days in order", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 1,
          daysOfWeek: [1, 3, 5],
        })
      ).toBe("Every week on Mon, Wed, Fri");
    });

    it("sorts unsorted daysOfWeek", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 1,
          daysOfWeek: [5, 1, 3],
        })
      ).toBe("Every week on Mon, Wed, Fri");
    });

    it("formats all 7 days", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 1,
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        })
      ).toBe("Every week on Sun, Mon, Tue, Wed, Thu, Fri, Sat");
    });

    it("formats interval=2 with days", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 2,
          daysOfWeek: [1, 3, 5],
        })
      ).toBe("Every 2 weeks on Mon, Wed, Fri");
    });

    it("formats weekend days", () => {
      expect(
        formatRecurrenceRule({
          frequency: "weekly",
          interval: 1,
          daysOfWeek: [0, 6],
        })
      ).toBe("Every week on Sun, Sat");
    });
  });

  describe("monthly", () => {
    it('formats plain monthly as "Every month"', () => {
      expect(formatRecurrenceRule({ frequency: "monthly", interval: 1 })).toBe("Every month");
    });

    it('formats interval=2 as "Every 2 months"', () => {
      expect(formatRecurrenceRule({ frequency: "monthly", interval: 2 })).toBe("Every 2 months");
    });

    it("formats dayOfMonth with ordinal suffix (1st)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 1,
        })
      ).toBe("Every month on the 1st");
    });

    it("formats dayOfMonth with ordinal suffix (2nd)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 2,
        })
      ).toBe("Every month on the 2nd");
    });

    it("formats dayOfMonth with ordinal suffix (3rd)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 3,
        })
      ).toBe("Every month on the 3rd");
    });

    it("formats dayOfMonth with ordinal suffix (4th)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 4,
        })
      ).toBe("Every month on the 4th");
    });

    it("formats dayOfMonth with ordinal suffix (11th - special case)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 11,
        })
      ).toBe("Every month on the 11th");
    });

    it("formats dayOfMonth with ordinal suffix (12th - special case)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 12,
        })
      ).toBe("Every month on the 12th");
    });

    it("formats dayOfMonth with ordinal suffix (13th - special case)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 13,
        })
      ).toBe("Every month on the 13th");
    });

    it("formats dayOfMonth with ordinal suffix (21st)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 21,
        })
      ).toBe("Every month on the 21st");
    });

    it("formats dayOfMonth with ordinal suffix (31st)", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          dayOfMonth: 31,
        })
      ).toBe("Every month on the 31st");
    });

    it("formats dayOfMonth with interval > 1", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 3,
          dayOfMonth: 15,
        })
      ).toBe("Every 3 months on the 15th");
    });

    it("formats nthWeekday: 1st Monday", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          nthWeekday: { n: 1, day: 1 },
        })
      ).toBe("Every month on the 1st Mon");
    });

    it("formats nthWeekday: 2nd Tuesday", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          nthWeekday: { n: 2, day: 2 },
        })
      ).toBe("Every month on the 2nd Tue");
    });

    it("formats nthWeekday: 3rd Friday", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          nthWeekday: { n: 3, day: 5 },
        })
      ).toBe("Every month on the 3rd Fri");
    });

    it("formats nthWeekday: 4th Thursday", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 1,
          nthWeekday: { n: 4, day: 4 },
        })
      ).toBe("Every month on the 4th Thu");
    });

    it("formats nthWeekday with interval > 1", () => {
      expect(
        formatRecurrenceRule({
          frequency: "monthly",
          interval: 2,
          nthWeekday: { n: 1, day: 1 },
        })
      ).toBe("Every 2 months on the 1st Mon");
    });
  });

  describe("yearly", () => {
    it('formats interval=1 as "Every year"', () => {
      expect(formatRecurrenceRule({ frequency: "yearly", interval: 1 })).toBe("Every year");
    });

    it('formats interval=2 as "Every 2 years"', () => {
      expect(formatRecurrenceRule({ frequency: "yearly", interval: 2 })).toBe("Every 2 years");
    });

    it('formats interval=5 as "Every 5 years"', () => {
      expect(formatRecurrenceRule({ frequency: "yearly", interval: 5 })).toBe("Every 5 years");
    });
  });
});
