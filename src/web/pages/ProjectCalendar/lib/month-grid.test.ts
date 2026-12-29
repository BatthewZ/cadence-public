import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskPriority } from "@/shared/types/roles";
import { taskFixture } from "@/web/test-fixtures";

import type { CalendarTask, Week } from "./month-grid";
import { buildMonthGrid, MAX_LANES, placeTasks } from "./month-grid";

function localDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function weekdayOf(iso: string): number {
  return localDate(iso).getDay();
}

function makeTask(overrides: Partial<CalendarTask> & { id: string }): CalendarTask {
  return taskFixture({ title: `Task ${overrides.id}`, ...overrides });
}

function chipIsosFor(layouts: ReturnType<typeof placeTasks>, taskId: string): string[] {
  const isos: string[] = [];
  for (const layout of layouts) {
    for (const [iso, list] of Object.entries(layout.chipsByIso)) {
      if (list.some((t) => t.id === taskId)) isos.push(iso);
    }
  }
  return isos.sort();
}

function allSegmentsFor(layouts: ReturnType<typeof placeTasks>, taskId: string) {
  return layouts.flatMap((layout) => layout.segments.filter((s) => s.task.id === taskId));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 11, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("buildMonthGrid", () => {
  it("aligns every month of 2026 to Monday-start weeks (months starting on all 7 weekdays)", () => {
    const firstDayWeekdays = new Set<number>();
    for (let month = 0; month < 12; month++) {
      firstDayWeekdays.add(new Date(2026, month, 1).getDay());

      const weeks = buildMonthGrid(2026, month);
      expect(weeks.length).toBeGreaterThanOrEqual(4);
      expect(weeks.length).toBeLessThanOrEqual(6);

      for (const week of weeks) {
        expect(week).toHaveLength(7);
        expect(weekdayOf(week[0].iso)).toBe(1);
        expect(weekdayOf(week[6].iso)).toBe(0);
      }

      const days = weeks.flat();
      for (let i = 1; i < days.length; i++) {
        const prev = localDate(days[i - 1].iso);
        const next = localDate(days[i].iso);
        expect(next.getTime() - prev.getTime()).toBeGreaterThanOrEqual(23 * 60 * 60 * 1000);
        expect(next.getTime() - prev.getTime()).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
      }

      const inMonth = days.filter((d) => d.inMonth);
      const daysInMonth = new Date(2026, month + 1, 0).getDate();
      expect(inMonth).toHaveLength(daysInMonth);
      expect(inMonth[0].iso).toBe(`2026-${String(month + 1).padStart(2, "0")}-01`);
      const firstIdx = days.findIndex((d) => d.inMonth);
      expect(firstIdx).toBe((new Date(2026, month, 1).getDay() + 6) % 7);
    }
    expect(firstDayWeekdays.size).toBe(7);
  });

  it("renders February 2027 (starts Monday, 28 days) as exactly 4 fully in-month weeks", () => {
    const weeks = buildMonthGrid(2027, 1);
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0].iso).toBe("2027-02-01");
    expect(weeks[3][6].iso).toBe("2027-02-28");
    expect(weeks.flat().every((d) => d.inMonth)).toBe(true);
  });

  it("includes Feb 29 in leap-year February 2028", () => {
    const weeks = buildMonthGrid(2028, 1);
    const days = weeks.flat();
    const leapDay = days.find((d) => d.iso === "2028-02-29");
    expect(leapDay).toBeDefined();
    expect(leapDay?.inMonth).toBe(true);
    const inMonth = days.filter((d) => d.inMonth);
    expect(inMonth).toHaveLength(29);
    expect(inMonth[inMonth.length - 1].iso).toBe("2028-02-29");
  });

  it("ends non-leap February 2026 on Feb 28 with no Feb 29 cell", () => {
    const weeks = buildMonthGrid(2026, 1);
    const days = weeks.flat();
    expect(days.some((d) => d.iso === "2026-02-29")).toBe(false);
    const inMonth = days.filter((d) => d.inMonth);
    expect(inMonth).toHaveLength(28);
    expect(inMonth[inMonth.length - 1].iso).toBe("2026-02-28");
  });

  it("renders May 2027 (starts Saturday, 31 days) as a 6-week grid", () => {
    const weeks = buildMonthGrid(2027, 4);
    expect(weeks).toHaveLength(6);
    expect(weeks[0][0].iso).toBe("2027-04-26");
    expect(weeks[0][0].inMonth).toBe(false);
    expect(weeks[0][5].iso).toBe("2027-05-01");
    expect(weeks[0][5].inMonth).toBe(true);
    expect(weeks[5][0].iso).toBe("2027-05-31");
    expect(weeks[5][0].inMonth).toBe(true);
    expect(weeks[5][6].iso).toBe("2027-06-06");
    expect(weeks[5][6].inMonth).toBe(false);
  });

  it("flags exactly one cell as today, matching the local calendar date", () => {
    const now = new Date();
    const weeks = buildMonthGrid(now.getFullYear(), now.getMonth());
    const todayCells = weeks.flat().filter((d) => d.isToday);
    expect(todayCells).toHaveLength(1);
    expect(todayCells[0].iso).toBe("2026-06-11");
  });

  it("flags no cell as today in a month that does not contain today", () => {
    const weeks = buildMonthGrid(2026, 8);
    expect(weeks.flat().some((d) => d.isToday)).toBe(false);
  });
});

describe("buildMonthGrid timezone safety", () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("marks the local date as today for users WEST of UTC (late evening, UTC already tomorrow)", () => {
    process.env.TZ = "America/New_York";
    expect(new Date("2026-06-12T03:00:00Z").getTimezoneOffset()).toBe(240);

    vi.setSystemTime(new Date("2026-06-12T03:00:00Z"));

    const weeks = buildMonthGrid(2026, 5);
    const todayCells = weeks.flat().filter((d) => d.isToday);
    expect(todayCells).toHaveLength(1);
    expect(todayCells[0].iso).toBe("2026-06-11");
    expect(weeks[0][0].iso).toBe("2026-06-01");
  });

  it("marks the local date as today for users EAST of UTC (early morning, UTC still yesterday)", () => {
    process.env.TZ = "Pacific/Auckland";
    expect(new Date("2026-06-11T13:00:00Z").getTimezoneOffset()).toBe(-720);

    vi.setSystemTime(new Date("2026-06-11T13:00:00Z"));

    const weeks = buildMonthGrid(2026, 5);
    const todayCells = weeks.flat().filter((d) => d.isToday);
    expect(todayCells).toHaveLength(1);
    expect(todayCells[0].iso).toBe("2026-06-12");
    expect(weeks[0][0].iso).toBe("2026-06-01");
  });
});

describe("placeTasks", () => {
  let weeks: Week[];

  beforeEach(() => {
    weeks = buildMonthGrid(2026, 5);
    expect(weeks).toHaveLength(5);
    expect(weeks[0][0].iso).toBe("2026-06-01");
  });

  it("returns one WeekLayout per week, parallel to the input", () => {
    const layouts = placeTasks(weeks, []);
    expect(layouts).toHaveLength(weeks.length);
    for (const layout of layouts) {
      expect(layout.segments).toEqual([]);
      expect(layout.chipsByIso).toEqual({});
    }
  });

  it("places a span contained in one week with exact columns and no clip flags", () => {
    const task = makeTask({
      id: "a",
      startDate: "2026-06-02T00:00:00.000Z",
      dueDate: "2026-06-05T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts[0].segments).toEqual([
      {
        task,
        colStart: 2,
        colEnd: 5,
        lane: 0,
        clippedLeft: false,
        clippedRight: false,
      },
    ]);
    for (let w = 1; w < layouts.length; w++) {
      expect(layouts[w].segments).toEqual([]);
    }
    expect(chipIsosFor(layouts, "a")).toEqual([]);
  });

  it("clips a span crossing a week boundary, setting clippedRight then clippedLeft", () => {
    const task = makeTask({
      id: "a",
      startDate: "2026-06-04T00:00:00.000Z",
      dueDate: "2026-06-10T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts[0].segments).toEqual([
      { task, colStart: 4, colEnd: 7, lane: 0, clippedLeft: false, clippedRight: true },
    ]);
    expect(layouts[1].segments).toEqual([
      { task, colStart: 1, colEnd: 3, lane: 0, clippedLeft: true, clippedRight: false },
    ]);
    expect(layouts[2].segments).toEqual([]);
  });

  it("clips spans at the month/grid edges and flags the off-grid continuation", () => {
    const fromMay = makeTask({
      id: "from-may",
      startDate: "2026-05-28T00:00:00.000Z",
      dueDate: "2026-06-02T00:00:00.000Z",
    });
    const intoJuly = makeTask({
      id: "into-july",
      startDate: "2026-06-29T00:00:00.000Z",
      dueDate: "2026-07-08T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [fromMay, intoJuly]);

    expect(layouts[0].segments).toEqual([
      {
        task: fromMay,
        colStart: 1,
        colEnd: 2,
        lane: 0,
        clippedLeft: true,
        clippedRight: false,
      },
    ]);
    expect(layouts[4].segments).toEqual([
      {
        task: intoJuly,
        colStart: 1,
        colEnd: 7,
        lane: 0,
        clippedLeft: false,
        clippedRight: true,
      },
    ]);
  });

  it("normalizes full ISO timestamps via slice(0,10) instead of UTC-parsing them", () => {
    const task = makeTask({
      id: "a",
      startDate: "2026-06-04T00:00:00.000Z",
      dueDate: "2026-06-05T23:59:59.000Z",
    });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts[0].segments).toEqual([
      { task, colStart: 4, colEnd: 5, lane: 0, clippedLeft: false, clippedRight: false },
    ]);
  });

  it("packs overlapping spans greedily into lanes 0, 1, 2 and demotes the 4th to per-day chips", () => {
    const a = makeTask({
      id: "a",
      startDate: "2026-06-01T00:00:00.000Z",
      dueDate: "2026-06-05T00:00:00.000Z",
    });
    const b = makeTask({
      id: "b",
      startDate: "2026-06-02T00:00:00.000Z",
      dueDate: "2026-06-06T00:00:00.000Z",
    });
    const c = makeTask({
      id: "c",
      startDate: "2026-06-03T00:00:00.000Z",
      dueDate: "2026-06-07T00:00:00.000Z",
    });
    const d = makeTask({
      id: "d",
      startDate: "2026-06-04T00:00:00.000Z",
      dueDate: "2026-06-06T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [d, c, b, a]);

    const w0 = layouts[0];
    expect(w0.segments).toHaveLength(MAX_LANES);
    const laneById = Object.fromEntries(w0.segments.map((s) => [s.task.id, s.lane]));
    expect(laneById).toEqual({ a: 0, b: 1, c: 2 });

    expect(allSegmentsFor(layouts, "d")).toEqual([]);
    expect(chipIsosFor(layouts, "d")).toEqual(["2026-06-04", "2026-06-05", "2026-06-06"]);
  });

  it("reuses a freed lane for non-overlapping spans (greedy lowest-free-lane)", () => {
    const a = makeTask({
      id: "a",
      startDate: "2026-06-01T00:00:00.000Z",
      dueDate: "2026-06-02T00:00:00.000Z",
    });
    const b = makeTask({
      id: "b",
      startDate: "2026-06-03T00:00:00.000Z",
      dueDate: "2026-06-04T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [a, b]);
    expect(layouts[0].segments.map((s) => [s.task.id, s.lane])).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
  });

  it("demotes per week: an overflowing task is chips in the crowded week but a bar in a quiet week", () => {
    const blockers = [1, 2, 3].map((n) =>
      makeTask({
        id: `blk${n}`,
        startDate: "2026-06-01T00:00:00.000Z",
        dueDate: "2026-06-07T00:00:00.000Z",
      })
    );
    const long = makeTask({
      id: "long",
      startDate: "2026-06-05T00:00:00.000Z",
      dueDate: "2026-06-09T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [...blockers, long]);

    expect(allSegmentsFor([layouts[0]], "long")).toEqual([]);
    expect(chipIsosFor([layouts[0]], "long")).toEqual(["2026-06-05", "2026-06-06", "2026-06-07"]);
    expect(allSegmentsFor([layouts[1]], "long")).toEqual([
      {
        task: long,
        colStart: 1,
        colEnd: 2,
        lane: 0,
        clippedLeft: true,
        clippedRight: false,
      },
    ]);
  });

  it("places due-only tasks as a single chip on the due day", () => {
    const task = makeTask({ id: "a", dueDate: "2026-06-15T00:00:00.000Z" });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts.every((l) => l.segments.length === 0)).toBe(true);
    expect(layouts[2].chipsByIso["2026-06-15"]).toEqual([task]);
    expect(chipIsosFor(layouts, "a")).toEqual(["2026-06-15"]);
  });

  it("places start-only tasks as a single chip on the start day", () => {
    const task = makeTask({ id: "a", startDate: "2026-06-03T00:00:00.000Z" });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts.every((l) => l.segments.length === 0)).toBe(true);
    expect(layouts[0].chipsByIso["2026-06-03"]).toEqual([task]);
  });

  it("degrades an inverted range (start after due) to a chip on the due day", () => {
    const task = makeTask({
      id: "a",
      startDate: "2026-06-10T00:00:00.000Z",
      dueDate: "2026-06-08T00:00:00.000Z",
    });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts.every((l) => l.segments.length === 0)).toBe(true);
    expect(chipIsosFor(layouts, "a")).toEqual(["2026-06-08"]);
  });

  it("ignores tasks with neither date", () => {
    const task = makeTask({ id: "a" });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts.every((l) => l.segments.length === 0)).toBe(true);
    expect(layouts.every((l) => Object.keys(l.chipsByIso).length === 0)).toBe(true);
  });

  it("drops dated work that falls entirely outside the visible grid", () => {
    const layouts = placeTasks(weeks, [
      makeTask({ id: "chip", dueDate: "2026-08-15T00:00:00.000Z" }),
      makeTask({
        id: "span",
        startDate: "2026-08-01T00:00:00.000Z",
        dueDate: "2026-08-10T00:00:00.000Z",
      }),
    ]);
    expect(layouts.every((l) => l.segments.length === 0)).toBe(true);
    expect(layouts.every((l) => Object.keys(l.chipsByIso).length === 0)).toBe(true);
  });

  it("sorts each day's chips by priority so per-cell truncation keeps important work visible", () => {
    const mk = (id: string, priority: TaskPriority) =>
      makeTask({ id, priority, dueDate: "2026-06-15T00:00:00.000Z", title: `t-${id}` });
    const low = mk("low", "low");
    const urgent = mk("urgent", "urgent");
    const none = mk("none", "none");
    const high = mk("high", "high");
    const layouts = placeTasks(weeks, [low, urgent, none, high]);

    const chips = layouts[2].chipsByIso["2026-06-15"];
    expect(chips.map((t) => t.id)).toEqual(["urgent", "high", "low", "none"]);
    expect(chips).toHaveLength(4);
  });

  it("places chips on visible out-of-month cells (they are real, rendered days)", () => {
    const task = makeTask({ id: "a", dueDate: "2026-07-03T00:00:00.000Z" });
    const layouts = placeTasks(weeks, [task]);
    expect(layouts[4].chipsByIso["2026-07-03"]).toEqual([task]);
  });
});
