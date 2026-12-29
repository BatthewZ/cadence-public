import { type CalendarDay, localToday, toCalendarDay } from "@/shared/lib/calendar-day";
import type { Task } from "@/shared/types/api";
import { TASK_PRIORITIES } from "@/shared/types/roles";

export type CalendarTask = Pick<
  Task,
  "id" | "title" | "completed" | "priority" | "startDate" | "dueDate"
>;

export interface GridDay {
  iso: CalendarDay;
  inMonth: boolean;
  isToday: boolean;
}

export type Week = GridDay[];

export const MAX_LANES = 3;

export interface SpanSegment {
  task: CalendarTask;
  colStart: number;
  colEnd: number;
  lane: number;
  clippedLeft: boolean;
  clippedRight: boolean;
}

export interface WeekLayout {
  segments: SpanSegment[];
  chipsByIso: Record<string, CalendarTask[]>;
}

export function buildMonthGrid(year: number, monthIndex: number): Week[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const mondayOffset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const weekCount = Math.ceil((mondayOffset + daysInMonth) / 7);

  const todayIso = localToday();

  const weeks: Week[] = [];
  for (let w = 0; w < weekCount; w++) {
    const week: GridDay[] = [];
    for (let col = 0; col < 7; col++) {
      const dayNum = w * 7 + col - mondayOffset + 1;
      const date = new Date(year, monthIndex, dayNum);
      const iso = localToday(date);
      week.push({
        iso,
        inMonth: dayNum >= 1 && dayNum <= daysInMonth,
        isToday: iso === todayIso,
      });
    }
    weeks.push(week);
  }
  return weeks;
}

function compareChips(a: CalendarTask, b: CalendarTask): number {
  return (
    TASK_PRIORITIES.indexOf(a.priority) - TASK_PRIORITIES.indexOf(b.priority) ||
    a.title.localeCompare(b.title) ||
    a.id.localeCompare(b.id)
  );
}

interface SpanInput {
  task: CalendarTask;
  startIso: CalendarDay;
  endIso: CalendarDay;
}

interface ChipInput {
  task: CalendarTask;
  iso: CalendarDay;
}

export function placeTasks(weeks: Week[], tasks: CalendarTask[]): WeekLayout[] {
  const spans: SpanInput[] = [];
  const chips: ChipInput[] = [];

  for (const task of tasks) {
    const start = toCalendarDay(task.startDate);
    const due = toCalendarDay(task.dueDate);

    if (start && due) {
      if (start > due) {
        chips.push({ task, iso: due });
      } else {
        spans.push({ task, startIso: start, endIso: due });
      }
    } else if (due) {
      chips.push({ task, iso: due });
    } else if (start) {
      chips.push({ task, iso: start });
    }
  }

  return weeks.map((week) => {
    const weekStartIso = week[0].iso;
    const weekEndIso = week[6].iso;
    const colByIso = new Map<string, number>(week.map((day, i) => [day.iso, i + 1]));

    const chipsByIso: Record<string, CalendarTask[]> = {};
    const addChip = (iso: string, task: CalendarTask): void => {
      (chipsByIso[iso] ??= []).push(task);
    };

    const candidates = spans
      .filter((s) => s.startIso <= weekEndIso && s.endIso >= weekStartIso)
      .map((s) => {
        const segStart = s.startIso > weekStartIso ? s.startIso : weekStartIso;
        const segEnd = s.endIso < weekEndIso ? s.endIso : weekEndIso;
        return {
          task: s.task,
          colStart: colByIso.get(segStart) as number,
          colEnd: colByIso.get(segEnd) as number,
          clippedLeft: s.startIso < weekStartIso,
          clippedRight: s.endIso > weekEndIso,
        };
      })
      .sort(
        (a, b) =>
          a.colStart - b.colStart || b.colEnd - a.colEnd || a.task.id.localeCompare(b.task.id)
      );

    const laneEnds: number[] = [];
    const segments: SpanSegment[] = [];
    for (const candidate of candidates) {
      let lane = -1;
      for (let i = 0; i < MAX_LANES; i++) {
        if ((laneEnds[i] ?? 0) < candidate.colStart) {
          lane = i;
          break;
        }
      }
      if (lane === -1) {
        for (let col = candidate.colStart; col <= candidate.colEnd; col++) {
          addChip(week[col - 1].iso, candidate.task);
        }
      } else {
        laneEnds[lane] = candidate.colEnd;
        segments.push({ ...candidate, lane });
      }
    }

    for (const chip of chips) {
      if (colByIso.has(chip.iso)) addChip(chip.iso, chip.task);
    }

    for (const iso of Object.keys(chipsByIso)) {
      chipsByIso[iso].sort(compareChips);
    }

    return { segments, chipsByIso };
  });
}
