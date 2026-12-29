export type CalendarDay = string & { readonly __calendarDay: true };

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DAY_OR_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?Z)?$/;

export function utcToday(now: Date = new Date()): CalendarDay {
  return now.toISOString().slice(0, 10) as CalendarDay;
}

export function toCalendarDay(value: string | null | undefined): CalendarDay | null {
  if (!value || !DAY_OR_UTC_TIMESTAMP.test(value)) return null;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  const day = utcToday(instant);
  return day === value.slice(0, 10) ? day : null;
}

export function localToday(now: Date = new Date()): CalendarDay {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}` as CalendarDay;
}

export function daysBetween(from: CalendarDay, to: CalendarDay): number {
  return (Date.parse(to) - Date.parse(from)) / MS_PER_DAY;
}

export function calendarDayToLocalDate(day: CalendarDay): Date {
  const [year, month, date] = day.split("-").map(Number);
  const localMidnight = new Date(2000, 0, 1);
  // Not new Date(year, …): years 0–99 become 1900–1999.
  localMidnight.setFullYear(year, month - 1, date);
  return localMidnight;
}

export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(utcToday(now));
}
