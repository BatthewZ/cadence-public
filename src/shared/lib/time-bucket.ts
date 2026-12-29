import { startOfUtcDay } from "./calendar-day";

export type TimeBucket = "overdue" | "today" | "this_week" | "next_week" | "this_month" | "later";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function getTimeBucket(dueDate: Date): TimeBucket {
  const today = startOfUtcDay();
  const daysFromToday = (days: number) => new Date(today.getTime() + days * MS_PER_DAY);
  const daysUntilNextMonday = 7 - ((today.getUTCDay() + 6) % 7);
  const startOfNextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));

  if (dueDate < today) return "overdue";
  if (dueDate < daysFromToday(1)) return "today";
  if (dueDate < daysFromToday(daysUntilNextMonday)) return "this_week";
  if (dueDate < daysFromToday(daysUntilNextMonday + 7)) return "next_week";
  if (dueDate < startOfNextMonth) return "this_month";
  return "later";
}
