import type { RecurrenceRule } from "../types/recurrence";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function parseRecurrenceRule(json: string | null | undefined): RecurrenceRule | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as RecurrenceRule;
  } catch {
    return null;
  }
}

export function computeNextDueDate(
  currentDueDate: Date,
  completionDate: Date,
  rule: RecurrenceRule
): Date | null {
  const anchor =
    currentDueDate.getTime() >= completionDate.getTime()
      ? new Date(currentDueDate.getTime())
      : new Date(completionDate.getTime());

  let result: Date;

  switch (rule.frequency) {
    case "daily":
      result = computeDaily(anchor, rule.interval);
      break;
    case "weekly":
      result = computeWeekly(anchor, rule.interval, rule.daysOfWeek);
      break;
    case "monthly":
      result = computeMonthly(anchor, rule.interval, rule.dayOfMonth, rule.nthWeekday);
      break;
    case "yearly":
      result = computeYearly(anchor, rule.interval);
      break;
  }

  while (result.getTime() <= anchor.getTime()) {
    const nudged = new Date(result.getTime());
    nudged.setUTCDate(nudged.getUTCDate() + 1);

    switch (rule.frequency) {
      case "daily":
        result = nudged;
        break;
      case "weekly":
        if (rule.daysOfWeek && rule.daysOfWeek.length > 0) {
          result = findNextMatchingDayOfWeek(nudged, rule.daysOfWeek);
        } else {
          result = nudged;
        }
        break;
      case "monthly":
        result = nudged;
        break;
      case "yearly":
        result = nudged;
        break;
    }
  }

  if (rule.endDate) {
    const end = parseISODate(rule.endDate);
    if (result.getTime() >= end.getTime()) {
      return null;
    }
  }

  return result;
}

const MS_PER_DAY = 86_400_000;

export function computeNextStartDate(
  nextDueDate: Date,
  prevStartDate: Date,
  prevDueDate: Date
): Date {
  const durationDays = Math.round((prevDueDate.getTime() - prevStartDate.getTime()) / MS_PER_DAY);
  const result = new Date(nextDueDate.getTime());
  result.setUTCDate(result.getUTCDate() - durationDays);
  return result;
}

function computeDaily(anchor: Date, interval: number): Date {
  const result = new Date(anchor.getTime());
  result.setUTCDate(result.getUTCDate() + interval);
  return result;
}

function computeWeekly(anchor: Date, interval: number, daysOfWeek?: number[]): Date {
  if (!daysOfWeek || daysOfWeek.length === 0) {
    const result = new Date(anchor.getTime());
    result.setUTCDate(result.getUTCDate() + interval * 7);
    return result;
  }

  const sorted = [...daysOfWeek].sort((a, b) => a - b);
  const anchorDay = anchor.getUTCDay();

  if (interval === 1) {
    for (const day of sorted) {
      if (day > anchorDay) {
        const result = new Date(anchor.getTime());
        result.setUTCDate(result.getUTCDate() + (day - anchorDay));
        if (result.getTime() > anchor.getTime()) {
          return result;
        }
      }
    }
  }

  const daysUntilNextWeekStart = 7 - anchorDay;
  const weeksToSkip = interval === 1 ? 0 : interval - 1;
  const nextWeekStart = new Date(anchor.getTime());
  nextWeekStart.setUTCDate(nextWeekStart.getUTCDate() + daysUntilNextWeekStart + weeksToSkip * 7);

  const firstMatchDay = sorted[0];
  const result = new Date(nextWeekStart.getTime());
  result.setUTCDate(result.getUTCDate() + firstMatchDay);
  return result;
}

function findNextMatchingDayOfWeek(from: Date, daysOfWeek: number[]): Date {
  const sorted = [...daysOfWeek].sort((a, b) => a - b);
  const result = new Date(from.getTime());
  for (let i = 0; i < 7; i++) {
    if (sorted.includes(result.getUTCDay())) {
      return result;
    }
    result.setUTCDate(result.getUTCDate() + 1);
  }
  return result;
}

function computeMonthly(
  anchor: Date,
  interval: number,
  dayOfMonth?: number,
  nthWeekday?: { n: number; day: number }
): Date {
  if (nthWeekday) {
    return computeMonthlyNthWeekday(anchor, interval, nthWeekday);
  }
  if (dayOfMonth !== undefined) {
    return computeMonthlyDayOfMonth(anchor, interval, dayOfMonth);
  }
  return computeMonthlyDayOfMonth(anchor, interval, anchor.getUTCDate());
}

function computeMonthlyDayOfMonth(anchor: Date, interval: number, targetDay: number): Date {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + interval;
  const targetDate = new Date(Date.UTC(year, month, 1));

  const targetYear = targetDate.getUTCFullYear();
  const targetMonth = targetDate.getUTCMonth();
  const daysInMonth = getDaysInMonth(targetYear, targetMonth);
  targetDate.setUTCDate(Math.min(targetDay, daysInMonth));

  return targetDate;
}

function computeMonthlyNthWeekday(
  anchor: Date,
  interval: number,
  nthWeekday: { n: number; day: number }
): Date {
  const targetMonth = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + interval, 1)
  );

  const year = targetMonth.getUTCFullYear();
  const month = targetMonth.getUTCMonth();

  return findNthWeekdayInMonth(year, month, nthWeekday.n, nthWeekday.day);
}

function findNthWeekdayInMonth(year: number, month: number, n: number, day: number): Date {
  const firstOfMonth = new Date(Date.UTC(year, month, 1));
  const firstDow = firstOfMonth.getUTCDay();
  const firstOccurrence = 1 + ((day - firstDow + 7) % 7);

  const daysInMonth = getDaysInMonth(year, month);
  const occurrences: number[] = [];
  let d = firstOccurrence;
  while (d <= daysInMonth) {
    occurrences.push(d);
    d += 7;
  }

  const index = Math.min(n, occurrences.length) - 1;
  return new Date(Date.UTC(year, month, occurrences[index]));
}

function computeYearly(anchor: Date, interval: number): Date {
  const targetYear = anchor.getUTCFullYear() + interval;
  const month = anchor.getUTCMonth();
  const day = anchor.getUTCDate();

  const daysInMonth = getDaysInMonth(targetYear, month);
  return new Date(Date.UTC(targetYear, month, Math.min(day, daysInMonth)));
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function parseISODate(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatRecurrenceRule(rule: RecurrenceRule): string {
  switch (rule.frequency) {
    case "daily":
      return rule.interval === 1 ? "Every day" : `Every ${rule.interval} days`;

    case "weekly": {
      const base = rule.interval === 1 ? "Every week" : `Every ${rule.interval} weeks`;
      if (rule.daysOfWeek && rule.daysOfWeek.length > 0) {
        const sorted = [...rule.daysOfWeek].sort((a, b) => a - b);
        const dayNames = sorted.map((d) => DAY_NAMES[d]);
        return `${base} on ${dayNames.join(", ")}`;
      }
      return base;
    }

    case "monthly": {
      const base = rule.interval === 1 ? "Every month" : `Every ${rule.interval} months`;
      if (rule.nthWeekday) {
        const ordinal = toOrdinal(rule.nthWeekday.n);
        const dayName = DAY_NAMES[rule.nthWeekday.day];
        return `${base} on the ${ordinal} ${dayName}`;
      }
      if (rule.dayOfMonth !== undefined) {
        return `${base} on the ${toOrdinal(rule.dayOfMonth)}`;
      }
      return base;
    }

    case "yearly":
      return rule.interval === 1 ? "Every year" : `Every ${rule.interval} years`;
  }
}

function toOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${n}th`;
  }
  const mod10 = n % 10;
  switch (mod10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
