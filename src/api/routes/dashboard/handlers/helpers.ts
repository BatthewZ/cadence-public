import { lt, type SQL, sql } from "drizzle-orm";

import { task } from "../../../../db/schema/task";
import { startOfUtcDay } from "../../../../shared/lib/calendar-day";

export const DUE_DATE_SENTINEL = 253402300799;

export const costAggregationColumns = {
  totalCost: sql<number>`COALESCE(SUM(${task.cost}), 0)`,
  completedCost: sql<number>`COALESCE(SUM(CASE WHEN ${task.completed} = 1 THEN ${task.cost} ELSE 0 END), 0)`,
  activeCost: sql<number>`COALESCE(SUM(CASE WHEN ${task.completed} = 0 THEN ${task.cost} ELSE 0 END), 0)`,
  tasksWithCost: sql<number>`COUNT(CASE WHEN ${task.cost} IS NOT NULL THEN 1 END)`,
};

export const emptyCostAggregation = {
  totalCost: 0,
  completedCost: 0,
  activeCost: 0,
  tasksWithCost: 0,
};

export const taskCountColumns = {
  activeCount: sql<number>`COUNT(CASE WHEN ${task.completed} = 0 THEN 1 END)`,
  completedCount: sql<number>`COUNT(CASE WHEN ${task.completed} = 1 THEN 1 END)`,
  totalCount: sql<number>`COUNT(${task.id})`,
};

export const emptyTaskCounts = { activeCount: 0, completedCount: 0, totalCount: 0 };

export function dueWithinDays(days: number): SQL {
  const dayAfterLast = startOfUtcDay();
  dayAfterLast.setUTCDate(dayAfterLast.getUTCDate() + days + 1);
  return lt(task.dueDate, dayAfterLast);
}

export function withDueDate<Row extends { id: string; dueDate: Date | null }>(
  row: Row
): Omit<Row, "dueDate"> & { dueDate: Date } {
  const { dueDate } = row;
  if (!dueDate) throw new Error(`Task ${row.id} has no due date in a list of dated tasks`);
  return { ...row, dueDate };
}
