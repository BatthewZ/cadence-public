import {
  type CalendarDay,
  calendarDayToLocalDate,
  daysBetween,
  localToday,
  toCalendarDay,
} from "@/shared/lib/calendar-day";

type WireDate = string | null | undefined;

interface DueTask {
  dueDate?: WireDate;
  completed?: boolean;
}

function daysUntil(dueDate: WireDate): number | null {
  const due = toCalendarDay(dueDate);
  return due && daysBetween(localToday(), due);
}

export function isOverdue({ dueDate, completed }: DueTask): boolean {
  const days = daysUntil(dueDate);
  return days !== null && days < 0 && !completed;
}

export function isDueToday(dueDate: WireDate): boolean {
  return daysUntil(dueDate) === 0;
}

export function formatDueDate(task: DueTask): string {
  const due = toCalendarDay(task.dueDate);
  if (!due) return "";
  const days = daysBetween(localToday(), due);

  if (isOverdue(task)) return `${-days}d overdue`;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return calendarDayToLocalDate(due).toLocaleDateString("en-US", {
    weekday: days > 1 && days <= 7 ? "short" : undefined,
    month: "short",
    day: "numeric",
  });
}

export function formatDay(value: WireDate, options?: Intl.DateTimeFormatOptions): string | null {
  const day = toCalendarDay(value);
  return day && calendarDayToLocalDate(day).toLocaleDateString(undefined, options);
}

export function addDays(day: CalendarDay, n: number): CalendarDay {
  const date = calendarDayToLocalDate(day);
  date.setDate(date.getDate() + n);
  return localToday(date);
}

export function endOfWeek(day: CalendarDay): CalendarDay {
  return addDays(day, (7 - calendarDayToLocalDate(day).getDay()) % 7);
}

export function endOfMonth(day: CalendarDay): CalendarDay {
  const date = calendarDayToLocalDate(day);
  date.setMonth(date.getMonth() + 1, 0);
  return localToday(date);
}

export function addMonths(d: Date, n: number): Date {
  const day = d.getDate();
  const result = new Date(d.getTime());
  // Not setMonth alone: Jan 31 + 1 month overflows into March.
  result.setDate(1);
  result.setMonth(result.getMonth() + n);
  const daysInTarget = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, daysInTarget));
  return result;
}
