import { and, count, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../../db/schema/auth";
import { project } from "../../../../db/schema/project";
import { task, taskGroup } from "../../../../db/schema/task";
import { OVERDUE_LIST_LIMIT, PROJECT_UPCOMING_DAYS } from "../../../../shared/constants/dashboard";
import { startOfUtcDay } from "../../../../shared/lib/calendar-day";
import type { AppEnv } from "../../../env";
import { logError } from "../../../lib/log-path";
import { requireParam } from "../../../lib/params";
import {
  costAggregationColumns,
  dueWithinDays,
  emptyCostAggregation,
  emptyTaskCounts,
  taskCountColumns,
  withDueDate,
} from "./helpers";

export async function projectDashboard(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");

  const today = startOfUtcDay();

  const [taskCountsRows, tasksByGroup, tasksPerMember, overdue, priorityBreakdown, upcoming] =
    await db.batch([
      db.select(taskCountColumns).from(task).where(eq(task.projectId, projectId)),
      db
        .select({
          taskGroupId: taskGroup.id,
          taskGroupName: taskGroup.name,
          count: count(),
        })
        .from(task)
        .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
        .where(eq(task.projectId, projectId))
        .groupBy(taskGroup.id, taskGroup.name),
      db
        .select({
          id: userTable.id,
          name: userTable.name,
          count: count(),
        })
        .from(task)
        .innerJoin(userTable, eq(task.assigneeId, userTable.id))
        .where(eq(task.projectId, projectId))
        .groupBy(userTable.id, userTable.name),
      db
        .select({
          id: task.id,
          title: task.title,
          priority: task.priority,
          dueDate: task.dueDate,
          assigneeId: task.assigneeId,
          assigneeName: sql<string | null>`${userTable.name}`.as("assignee_name"),
          assigneeImage: sql<string | null>`${userTable.image}`.as("assignee_image"),
          taskGroupName: sql<string>`${taskGroup.name}`.as("tg_name"),
        })
        .from(task)
        .leftJoin(userTable, eq(task.assigneeId, userTable.id))
        .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
        .where(
          and(
            eq(task.projectId, projectId),
            isNotNull(task.dueDate),
            lt(task.dueDate, today),
            eq(task.completed, false)
          )
        )
        .orderBy(task.dueDate, task.id)
        .limit(OVERDUE_LIST_LIMIT),
      db
        .select({
          priority: task.priority,
          count: count(),
        })
        .from(task)
        .where(and(eq(task.projectId, projectId), eq(task.completed, false)))
        .groupBy(task.priority),
      db
        .select({
          id: task.id,
          title: task.title,
          completed: task.completed,
          priority: task.priority,
          dueDate: task.dueDate,
          assigneeId: task.assigneeId,
          taskGroupId: task.taskGroupId,
          taskGroupName: taskGroup.name,
        })
        .from(task)
        .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
        .where(
          and(
            eq(task.projectId, projectId),
            isNotNull(task.dueDate),
            gte(task.dueDate, today),
            dueWithinDays(PROJECT_UPCOMING_DAYS),
            eq(task.completed, false)
          )
        )
        .orderBy(task.dueDate, task.id),
    ] as const);

  const taskCounts = taskCountsRows[0] ?? emptyTaskCounts;

  let costAggregation = emptyCostAggregation;
  try {
    const costResult = await db
      .select(costAggregationColumns)
      .from(task)
      .where(eq(task.projectId, projectId));
    costAggregation = costResult[0] ?? emptyCostAggregation;
  } catch (error) {
    logError("Failed to fetch cost aggregation for project dashboard", { projectId }, error, c);
  }

  let budget: number | null = null;
  try {
    const [proj] = await db
      .select({ budget: project.budget })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1);
    budget = proj?.budget ?? null;
  } catch (error) {
    logError("Failed to fetch project budget for project dashboard", { projectId }, error, c);
  }

  let costPerMember: { id: string; name: string; totalCost: number }[] = [];
  try {
    costPerMember = await db
      .select({
        id: userTable.id,
        name: userTable.name,
        totalCost: sql<number>`COALESCE(SUM(${task.cost}), 0)`,
      })
      .from(task)
      .innerJoin(userTable, eq(task.assigneeId, userTable.id))
      .where(and(eq(task.projectId, projectId), isNotNull(task.cost)))
      .groupBy(userTable.id, userTable.name);
  } catch (error) {
    logError("Failed to fetch cost per member for project dashboard", { projectId }, error, c);
  }

  return c.json({
    taskCounts,
    tasksByGroup,
    tasksPerMember,
    upcomingTasks: upcoming.map(withDueDate),
    overdueTasks: overdue.map(withDueDate),
    priorityBreakdown,
    costAggregation,
    budget,
    costPerMember,
  });
}
