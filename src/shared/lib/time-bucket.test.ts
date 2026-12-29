import { afterEach, describe, expect, it, vi } from "vitest";

import { getTimeBucket, type TimeBucket } from "./time-bucket";

afterEach(() => {
  vi.useRealTimers();
});

const firstInstant = (day: string) => `${day}T00:00:00.000Z`;
const lastInstant = (day: string) => `${day}T23:59:59.999Z`;

type BucketSpan = [bucket: TimeBucket, firstDay: string, lastDay: string];

const CASES: { today: string; spans: BucketSpan[] }[] = [
  {
    today: "Wednesday 2026-03-11",
    spans: [
      ["overdue", "2020-01-01", "2026-03-10"],
      ["today", "2026-03-11", "2026-03-11"],
      ["this_week", "2026-03-12", "2026-03-15"],
      ["next_week", "2026-03-16", "2026-03-22"],
      ["this_month", "2026-03-23", "2026-03-31"],
      ["later", "2026-04-01", "2030-01-01"],
    ],
  },
  {
    today: "Sunday 2026-03-15",
    spans: [
      ["overdue", "2020-01-01", "2026-03-14"],
      ["today", "2026-03-15", "2026-03-15"],
      ["next_week", "2026-03-16", "2026-03-22"],
      ["this_month", "2026-03-23", "2026-03-31"],
      ["later", "2026-04-01", "2030-01-01"],
    ],
  },
  {
    today: "Monday 2026-03-16",
    spans: [
      ["overdue", "2020-01-01", "2026-03-15"],
      ["today", "2026-03-16", "2026-03-16"],
      ["this_week", "2026-03-17", "2026-03-22"],
      ["next_week", "2026-03-23", "2026-03-29"],
      ["this_month", "2026-03-30", "2026-03-31"],
      ["later", "2026-04-01", "2030-01-01"],
    ],
  },
  {
    today: "last day of the year, Thursday 2026-12-31",
    spans: [
      ["overdue", "2020-01-01", "2026-12-30"],
      ["today", "2026-12-31", "2026-12-31"],
      ["this_week", "2027-01-01", "2027-01-03"],
      ["next_week", "2027-01-04", "2027-01-10"],
      ["later", "2027-01-11", "2030-01-01"],
    ],
  },
];

describe.each(CASES)("getTimeBucket on $today", ({ today, spans }) => {
  const day = today.slice(-10);

  it.each(spans)("puts %s from %s to %s", (bucket, firstDay, lastDay) => {
    for (const now of [firstInstant(day), lastInstant(day)]) {
      vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
      expect(getTimeBucket(new Date(firstInstant(firstDay)))).toBe(bucket);
      expect(getTimeBucket(new Date(lastInstant(lastDay)))).toBe(bucket);
    }
  });
});
