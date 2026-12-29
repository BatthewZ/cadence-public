import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskLabelInfo } from "@/shared/schemas/label";
import { taskFixture } from "@/web/test-fixtures";

import type { TimelineTask } from "./grouping";
import {
  getDefaultOpenKeys,
  groupTasksByLabel,
  groupTimelineTasks,
  parseGroupingMode,
} from "./grouping";

const bug: TaskLabelInfo = { id: "l-bug", name: "bug", color: "#ef4444" };
const feature: TaskLabelInfo = { id: "l-feat", name: "Feature", color: "#3b82f6" };
const urgent: TaskLabelInfo = { id: "l-urg", name: "URGENT", color: "#f59e0b" };

function makeTask(overrides: Partial<TimelineTask> & { id: string }): TimelineTask {
  return taskFixture({ title: `Task ${overrides.id}`, taskGroupId: "tg-1", ...overrides });
}

describe("groupTasksByLabel", () => {
  it("returns an empty array for no tasks", () => {
    expect(groupTasksByLabel([])).toEqual([]);
  });

  it("places a multi-label task in every matching group (duplication is intentional)", () => {
    const tasks = [
      makeTask({ id: "t-1", labels: [bug, feature] }),
      makeTask({ id: "t-2", labels: [bug] }),
    ];

    const groups = groupTasksByLabel(tasks);

    expect(groups.map((g) => g.key)).toEqual(["l-bug", "l-feat"].map((id) => `label-${id}`));

    const bugGroup = groups.find((g) => g.key === "label-l-bug")!;
    const featGroup = groups.find((g) => g.key === "label-l-feat")!;

    expect(bugGroup.tasks.map((t) => t.id)).toEqual(["t-1", "t-2"]);
    expect(featGroup.tasks.map((t) => t.id)).toEqual(["t-1"]);
  });

  it("sorts label groups by name case-insensitively", () => {
    const tasks = [
      makeTask({ id: "t-1", labels: [urgent] }),
      makeTask({ id: "t-2", labels: [bug] }),
      makeTask({ id: "t-3", labels: [feature] }),
    ];

    const groups = groupTasksByLabel(tasks);

    expect(groups.map((g) => g.label)).toEqual(["bug", "Feature", "URGENT"]);
  });

  it("uses label-${id} keys and exposes the label color via meta", () => {
    const groups = groupTasksByLabel([makeTask({ id: "t-1", labels: [bug] })]);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("label-l-bug");
    expect(groups[0].meta?.color).toBe("#ef4444");
  });

  it("puts unlabeled tasks in a trailing 'No label' group with the unlabeled icon", () => {
    const tasks = [
      makeTask({ id: "t-1" }),
      makeTask({ id: "t-2", labels: [] }),
      makeTask({ id: "t-3", labels: [urgent] }),
    ];

    const groups = groupTasksByLabel(tasks);

    expect(groups.map((g) => g.key)).toEqual(["label-l-urg", "label-none"]);
    const noLabel = groups[groups.length - 1];
    expect(noLabel.label).toBe("No label");
    expect(noLabel.meta?.icon).toBe("unlabeled");
    expect(noLabel.tasks.map((t) => t.id)).toEqual(["t-1", "t-2"]);
  });

  it("omits the 'No label' group when every task has a label", () => {
    const groups = groupTasksByLabel([makeTask({ id: "t-1", labels: [bug] })]);

    expect(groups.map((g) => g.key)).toEqual(["label-l-bug"]);
  });

  it("only creates groups for labels actually present on tasks (empty-group filtering)", () => {
    const groups = groupTasksByLabel([makeTask({ id: "t-1", labels: [feature] })]);

    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("Feature");
  });
});

describe("groupTimelineTasks (label mode)", () => {
  it("dispatches 'label' to groupTasksByLabel without needing taskGroups or members", () => {
    const tasks = [makeTask({ id: "t-1", labels: [bug] }), makeTask({ id: "t-2" })];

    const groups = groupTimelineTasks("label", tasks, [], []);

    expect(groups.map((g) => g.key)).toEqual(["label-l-bug", "label-none"]);
  });
});

describe("parseGroupingMode", () => {
  it("accepts 'label'", () => {
    expect(parseGroupingMode("label")).toBe("label");
  });

  it("falls back to 'dueDate' for null or unknown values", () => {
    expect(parseGroupingMode(null)).toBe("dueDate");
    expect(parseGroupingMode("labels")).toBe("dueDate");
  });
});

describe("getDefaultOpenKeys (label mode)", () => {
  it("opens all label groups by default (matching taskGroup/assignee behavior)", () => {
    const groups = groupTasksByLabel([
      makeTask({ id: "t-1", labels: [bug, feature] }),
      makeTask({ id: "t-2" }),
    ]);

    expect(getDefaultOpenKeys("label", groups)).toEqual([
      "label-l-bug",
      "label-l-feat",
      "label-none",
    ]);
  });
});

describe.each([
  { zone: "UTC", offset: 0 },
  { zone: "America/New_York", offset: 240 },
  { zone: "Australia/Sydney", offset: -600 },
])("due-date grouping in $zone", ({ zone, offset }) => {
  const WEDNESDAY = [2026, 5, 10] as const;

  beforeEach(() => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(...WEDNESDAY, 12));
    expect(new Date().getTimezoneOffset()).toBe(offset);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  function bucketsOf(tasks: TimelineTask[]) {
    return Object.fromEntries(
      groupTimelineTasks("dueDate", tasks, [], []).map((g) => [g.key, g.tasks.map((t) => t.id)])
    );
  }

  const dayOf = (day: string) => makeTask({ id: day, dueDate: day });
  const timestampOf = (day: string) => makeTask({ id: day, dueDate: `${day}T00:00:00.000Z` });

  it.each([
    { form: "API timestamps", make: timestampOf },
    { form: "unsent edits", make: dayOf },
  ])("puts $form in the bucket of their stored day", ({ make }) => {
    const days = [
      "2026-06-09",
      "2026-06-10",
      "2026-06-11",
      "2026-06-14",
      "2026-06-15",
      "2026-06-21",
      "2026-06-22",
      "2026-06-30",
      "2026-07-01",
    ];

    expect(bucketsOf(days.map(make))).toEqual({
      overdue: ["2026-06-09"],
      today: ["2026-06-10"],
      "this-week": ["2026-06-11", "2026-06-14"],
      "next-week": ["2026-06-15", "2026-06-21"],
      "this-month": ["2026-06-22", "2026-06-30"],
      later: ["2026-07-01"],
    });
  });

  it.each([
    { moment: "the last second of the day", time: [23, 59, 59] },
    { moment: "the first second of the day", time: [0, 0, 1] },
  ] as const)("keeps today's task under Today at $moment", ({ time }) => {
    vi.setSystemTime(new Date(...WEDNESDAY, ...time));

    expect(bucketsOf(["2026-06-09", "2026-06-10", "2026-06-11"].map(timestampOf))).toEqual({
      overdue: ["2026-06-09"],
      today: ["2026-06-10"],
      "this-week": ["2026-06-11"],
    });
  });

  it("ends the week today on a Sunday", () => {
    vi.setSystemTime(new Date(2026, 5, 14, 12));

    expect(bucketsOf(["2026-06-14", "2026-06-15"].map(timestampOf))).toEqual({
      today: ["2026-06-14"],
      "next-week": ["2026-06-15"],
    });
  });

  it("puts finished past work under Earlier, not Overdue", () => {
    const done = { ...timestampOf("2026-06-01"), id: "done", completed: true };
    const open = { ...timestampOf("2026-06-01"), id: "open" };

    expect(bucketsOf([done, open])).toEqual({ overdue: ["open"], earlier: ["done"] });
  });

  it("treats an unreadable due date as no date", () => {
    expect(bucketsOf([makeTask({ id: "bad", dueDate: "soon" })])).toEqual({
      unscheduled: ["bad"],
    });
  });
});
