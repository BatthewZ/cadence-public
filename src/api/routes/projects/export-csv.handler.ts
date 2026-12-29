import { asc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../db/schema/auth";
import { label, taskLabel } from "../../../db/schema/label";
import { project } from "../../../db/schema/project";
import { task, taskGroup } from "../../../db/schema/task";
import type { AppEnv } from "../../env";
import { toCsv } from "../../lib/csv";
import { errorResponse } from "../../lib/error-response";
import { requireParam } from "../../lib/params";

const CSV_HEADERS = [
  "title",
  "group",
  "assignee_email",
  "due_date",
  "priority",
  "labels",
  "completed",
  "cost",
] as const;

function formatCostCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export async function exportProjectCsv(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");
  const db = c.get("db");

  const [projectRows, taskRows, labelRows] = await db.batch([
    db.select({ name: project.name }).from(project).where(eq(project.id, projectId)).limit(1),
    db
      .select({
        id: task.id,
        title: task.title,
        groupName: taskGroup.name,
        assigneeEmail: userTable.email,
        dueDate: task.dueDate,
        priority: task.priority,
        completed: task.completed,
        cost: task.cost,
      })
      .from(task)
      .innerJoin(taskGroup, eq(task.taskGroupId, taskGroup.id))
      .leftJoin(userTable, eq(task.assigneeId, userTable.id))
      .where(eq(task.projectId, projectId))
      .orderBy(asc(taskGroup.position), asc(task.position)),
    db
      .select({ taskId: taskLabel.taskId, name: label.name })
      .from(taskLabel)
      .innerJoin(label, eq(taskLabel.labelId, label.id))
      .innerJoin(task, eq(taskLabel.taskId, task.id))
      .where(eq(task.projectId, projectId))
      .orderBy(asc(label.name)),
  ] as const);

  const projectRow = projectRows[0];
  if (!projectRow) return errorResponse(c, "Project not found", 404);

  const labelsByTask = new Map<string, string[]>();
  for (const row of labelRows) {
    const names = labelsByTask.get(row.taskId);
    if (names) {
      names.push(row.name);
    } else {
      labelsByTask.set(row.taskId, [row.name]);
    }
  }

  const csv = toCsv(
    CSV_HEADERS,
    taskRows.map((t) => ({
      title: t.title,
      group: t.groupName,
      assignee_email: t.assigneeEmail,
      due_date: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
      priority: t.priority,
      labels: labelsByTask.get(t.id)?.join(";") ?? "",
      completed: t.completed,
      cost: t.cost === null ? null : formatCostCents(t.cost),
    }))
  );

  const safeName = projectRow.name.replace(/[\r\n"\\/]/g, "_").trim() || "tasks";

  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="${safeName}.csv"`);
  return c.body(csv);
}
