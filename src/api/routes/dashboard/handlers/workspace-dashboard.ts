import { and, count, eq, isNotNull, lt, ne, sql } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../../db/schema/auth";
import { project, projectMember } from "../../../../db/schema/project";
import { task } from "../../../../db/schema/task";
import { OVERDUE_LIST_LIMIT } from "../../../../shared/constants/dashboard";
import { startOfUtcDay } from "../../../../shared/lib/calendar-day";
import type { AppEnv } from "../../../env";
import { logError } from "../../../lib/log-path";
import { requireParam } from "../../../lib/params";
import { visibleProjectsFilter } from "../../../middleware/authorize";
import {
  costAggregationColumns,
  emptyCostAggregation,
  emptyTaskCounts,
  taskCountColumns,
  withDueDate,
} from "./helpers";

export async function workspaceDashboard(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");

  const visible = and(eq(project.workspaceId, workspaceId), visibleProjectsFilter(c, project.id));
  const visibleActive = and(visible, eq(project.status, "active"));

  const projectsQuery = db
    .select({
      id: project.id,
      name: project.name,
      status: project.status,
      ...taskCountColumns,
    })
    .from(project)
    .leftJoin(task, eq(task.projectId, project.id))
    .where(visible)
    .groupBy(project.id, project.name, project.status);

  const memberCountsQuery = db
    .select({
      projectId: projectMember.projectId,
      memberCount: count(),
    })
    .from(projectMember)
    .innerJoin(project, eq(projectMember.projectId, project.id))
    .where(visible)
    .groupBy(projectMember.projectId);

  const taskCountsQuery = db
    .select(taskCountColumns)
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .where(visibleActive);

  const priorityQuery = db
    .select({
      priority: task.priority,
      count: count(),
    })
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .where(and(visibleActive, eq(task.completed, false)))
    .groupBy(task.priority);

  const workloadQuery = db
    .select({
      id: userTable.id,
      name: userTable.name,
      image: userTable.image,
      count: count(),
    })
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .innerJoin(userTable, eq(task.assigneeId, userTable.id))
    .where(and(visibleActive, eq(task.completed, false)))
    .groupBy(userTable.id, userTable.name, userTable.image);

  const overdueQuery = db
    .select({
      // Not plain columns: D1 batch results merge same-named columns (task.id/project.id, project.name/user.name).
      id: sql<string>`${task.id}`.as("task_id"),
      title: task.title,
      priority: task.priority,
      dueDate: task.dueDate,
      projectId: sql<string>`${project.id}`.as("project_id"),
      projectName: sql<string>`${project.name}`.as("project_name"),
      assigneeName: sql<string | null>`${userTable.name}`.as("assignee_name"),
      assigneeImage: sql<string | null>`${userTable.image}`.as("assignee_image"),
    })
    .from(task)
    .innerJoin(project, eq(task.projectId, project.id))
    .leftJoin(userTable, eq(task.assigneeId, userTable.id))
    .where(
      and(
        visibleActive,
        isNotNull(task.dueDate),
        lt(task.dueDate, startOfUtcDay()),
        eq(task.completed, false)
      )
    )
    .orderBy(task.dueDate, task.id)
    .limit(OVERDUE_LIST_LIMIT);

  const archivedSummaryQuery = db
    .select({
      status: project.status,
      projectCount: sql<number>`COUNT(DISTINCT ${project.id})`,
      totalTasks: sql<number>`COUNT(${task.id})`,
      completedTasks: sql<number>`COUNT(CASE WHEN ${task.completed} = 1 THEN 1 END)`,
    })
    .from(project)
    .leftJoin(task, eq(task.projectId, project.id))
    .where(and(visible, ne(project.status, "active")))
    .groupBy(project.status);

  const [
    projects,
    memberCounts,
    taskCountsRows,
    priorityBreakdown,
    tasksPerMember,
    overdueTasks,
    archivedSummary,
  ] = await db.batch([
    projectsQuery,
    memberCountsQuery,
    taskCountsQuery,
    priorityQuery,
    workloadQuery,
    overdueQuery,
    archivedSummaryQuery,
  ] as const);

  const taskCounts = taskCountsRows[0] ?? emptyTaskCounts;

  const memberCountMap = new Map(memberCounts.map((m) => [m.projectId, m.memberCount]));

  const projectsResult = projects.map((p) => ({
    id: p.id,
    name: p.name,
    status: p.status,
    taskCounts: {
      active: p.activeCount,
      completed: p.completedCount,
      total: p.totalCount,
    },
    memberCount: memberCountMap.get(p.id) ?? 0,
  }));

  let costAggregation = emptyCostAggregation;
  try {
    const costRows = await db
      .select(costAggregationColumns)
      .from(task)
      .innerJoin(project, eq(task.projectId, project.id))
      .where(visibleActive);
    costAggregation = costRows[0] ?? emptyCostAggregation;
  } catch (error) {
    logError("Failed to fetch cost aggregation for workspace dashboard", { workspaceId }, error, c);
  }

  return c.json({
    projects: projectsResult,
    taskCounts,
    priorityBreakdown,
    tasksPerMember,
    overdueTasks: overdueTasks.map(withDueDate),
    costAggregation,
    archivedSummary,
  });
}
