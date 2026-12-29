import { and, asc, count, eq, exists, getTableColumns, inArray, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../../db";
import { user as userTable } from "../../../../db/schema/auth";
import { label, taskLabel } from "../../../../db/schema/label";
import { project } from "../../../../db/schema/project";
import { comment, subtask, task, taskGroup } from "../../../../db/schema/task";
import { taskAttachment } from "../../../../db/schema/task-attachment";
import { WRITE_ERROR_CODES } from "../../../../shared/constants/offline-sync";
import { startOfUtcDay } from "../../../../shared/lib/calendar-day";
import type { TaskLabelInfo } from "../../../../shared/schemas/label";
import {
  createTaskSchema,
  dateRangeError,
  updateTaskSchema,
} from "../../../../shared/schemas/task";
import type { AppEnv } from "../../../env";
import {
  ASSIGNEE_NOT_ASSIGNABLE_MESSAGE,
  canUserBeAssigned,
} from "../../../lib/assignee-validation";
import { clientIdConflict } from "../../../lib/client-id";
import { deferWork } from "../../../lib/defer";
import { errorResponse } from "../../../lib/error-response";
import { createNotification } from "../../../lib/notifications";
import { requireParam } from "../../../lib/params";
import { retryOnPositionConflict } from "../../../lib/position-conflict";
import { validJson } from "../../../lib/validated";
import {
  buildTaskEventData,
  computeChanges,
  currentProjectTarget,
  detectAdditionalEvents,
  dispatchWebhook,
  resolveTaskEnrichment,
  resolveUser,
} from "../../../lib/webhook-payloads";
import { positionAtEnd } from "../helpers/column-position";
import { type ActivityEntry, logActivity, logActivityBatch } from "../log-activity";
import { serializeTask } from "../serialize";

export async function createTask(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, createTaskSchema);

  const [groupResult, projectResult] = await db.batch([
    db
      .select()
      .from(taskGroup)
      .where(and(eq(taskGroup.id, body.taskGroupId), eq(taskGroup.projectId, projectId)))
      .limit(1),
    db
      .select({ autoAssignCreator: project.autoAssignCreator })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
  ] as const);

  const group = groupResult[0];
  if (!group) {
    return errorResponse(c, "Task group not found in this project", 404);
  }

  const idConflict = await clientIdConflict(c, task, body.id);
  if (idConflict) return idConflict;

  const id = body.id ?? crypto.randomUUID();
  const now = new Date();

  const isCompleted = group.isCompletionGroup;

  const assigneeId =
    body.assigneeId !== undefined
      ? (body.assigneeId ?? null)
      : projectResult[0]?.autoAssignCreator
        ? user.id
        : null;

  if (
    assigneeId !== null &&
    assigneeId !== user.id &&
    !(await canUserBeAssigned(db, projectId, assigneeId))
  ) {
    return errorResponse(c, ASSIGNEE_NOT_ASSIGNABLE_MESSAGE, 400);
  }

  const dueDate = body.dueDate
    ? new Date(body.dueDate)
    : body.recurrenceRule && !body.startDate
      ? startOfUtcDay(now)
      : null;

  const startDate = body.startDate ? new Date(body.startDate) : null;

  const newTask = await retryOnPositionConflict(async () => {
    const position = await positionAtEnd(db, body.taskGroupId);

    const row = {
      id,
      projectId,
      taskGroupId: body.taskGroupId,
      title: body.title,
      description: body.description ?? null,
      assigneeId,
      priority: body.priority ?? "none",
      completed: isCompleted,
      completedAt: isCompleted ? now : null,
      completedBy: isCompleted ? user.id : null,
      startDate,
      dueDate,
      cost: body.cost ?? null,
      icon: body.icon ?? null,
      recurrenceRule: body.recurrenceRule ? JSON.stringify(body.recurrenceRule) : null,
      recurrenceSeriesId: body.recurrenceRule ? crypto.randomUUID() : null,
      recurrenceParentId: null,
      sourceUid: null,
      position,
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(task).values(row);
    return row;
  });

  const createApiTokenId = c.get("apiToken")?.id ?? null;

  deferWork(c, async () => {
    await logActivity(db, {
      taskId: id,
      actorId: user.id,
      action: "created",
      apiTokenId: createApiTokenId,
    });
    if (newTask.assigneeId && newTask.assigneeId !== user.id) {
      await createNotification(db, {
        userId: newTask.assigneeId,
        type: "task_assigned",
        title: `You were assigned to "${body.title}"`,
        actorId: user.id,
        projectId,
        taskId: id,
      });
    }
  });

  const createdEnrichment = await resolveTaskEnrichment(
    db,
    newTask as Parameters<typeof resolveTaskEnrichment>[1]
  );
  dispatchWebhook(c, currentProjectTarget(c), [
    {
      event: "task.created",
      data: buildTaskEventData(
        newTask as Parameters<typeof buildTaskEventData>[0],
        createdEnrichment
      ),
    },
  ]);

  let assigneeName: string | null = null;
  let assigneeAvatarUrl: string | null = null;
  if (newTask.assigneeId) {
    if (newTask.assigneeId === user.id) {
      assigneeName = user.name;
      assigneeAvatarUrl = user.image ?? null;
    } else {
      const [assignee] = await db
        .select({ name: userTable.name, image: userTable.image })
        .from(userTable)
        .where(eq(userTable.id, newTask.assigneeId))
        .limit(1);
      if (assignee) {
        assigneeName = assignee.name;
        assigneeAvatarUrl = assignee.image ?? null;
      }
    }
  }

  return c.json(
    {
      task: {
        ...serializeTask(newTask),
        assigneeName,
        assigneeAvatarUrl,
      },
    },
    201
  );
}

export async function listTasks(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");

  const taskGroupIdFilter = c.req.query("taskGroupId");
  const assigneeIdFilter = c.req.query("assigneeId");
  const completedFilter = c.req.query("completed");
  const priorityFilter = c.req.query("priority");
  const labelIdFilter = c.req.query("labelId");

  const conditions = [eq(task.projectId, projectId)];

  if (taskGroupIdFilter) {
    conditions.push(eq(task.taskGroupId, taskGroupIdFilter));
  }
  if (assigneeIdFilter) {
    conditions.push(eq(task.assigneeId, assigneeIdFilter));
  }
  if (completedFilter !== undefined) {
    conditions.push(eq(task.completed, completedFilter === "true"));
  }
  if (priorityFilter) {
    conditions.push(eq(task.priority, priorityFilter));
  }
  if (labelIdFilter) {
    const labelIds = labelIdFilter.split(",").filter(Boolean);
    if (labelIds.length > 0) {
      conditions.push(
        exists(
          db
            .select({ x: sql`1` })
            .from(taskLabel)
            .where(and(eq(taskLabel.taskId, task.id), inArray(taskLabel.labelId, labelIds)))
        )
      );
    }
  }

  const subtaskCounts = db
    .select({
      taskId: subtask.taskId,
      cnt: sql<number>`COUNT(*)`.as("subtask_cnt"),
      completed: sql<number>`SUM(CASE WHEN ${subtask.completed} = 1 THEN 1 ELSE 0 END)`.as(
        "subtask_completed"
      ),
    })
    .from(subtask)
    .groupBy(subtask.taskId)
    .as("sc");

  const commentCounts = db
    .select({
      taskId: comment.taskId,
      cnt: sql<number>`COUNT(*)`.as("comment_cnt"),
    })
    .from(comment)
    .groupBy(comment.taskId)
    .as("cc");

  const attachmentCounts = db
    .select({
      taskId: taskAttachment.taskId,
      cnt: sql<number>`COUNT(*)`.as("attachment_cnt"),
    })
    .from(taskAttachment)
    .groupBy(taskAttachment.taskId)
    .as("ac");

  const taskLabelsSubquery = db
    .select({
      taskId: taskLabel.taskId,
      labelsJson:
        sql<string>`JSON_GROUP_ARRAY(JSON_OBJECT('id', ${label.id}, 'name', ${label.name}, 'color', ${label.color}))`.as(
          "labels_json"
        ),
    })
    .from(taskLabel)
    .innerJoin(label, eq(taskLabel.labelId, label.id))
    .groupBy(taskLabel.taskId)
    .as("tl");

  const tasks = await db
    .select({
      ...getTableColumns(task),
      assigneeName: userTable.name,
      assigneeAvatarUrl: userTable.image,
      subtaskCount: sql<number>`COALESCE(${subtaskCounts.cnt}, 0)`.as("subtaskCount"),
      subtaskCompletedCount: sql<number>`COALESCE(${subtaskCounts.completed}, 0)`.as(
        "subtaskCompletedCount"
      ),
      commentCount: sql<number>`COALESCE(${commentCounts.cnt}, 0)`.as("commentCount"),
      attachmentCount: sql<number>`COALESCE(${attachmentCounts.cnt}, 0)`.as("attachmentCount"),
      labelsJson: taskLabelsSubquery.labelsJson,
    })
    .from(task)
    .leftJoin(userTable, eq(task.assigneeId, userTable.id))
    .leftJoin(subtaskCounts, eq(task.id, subtaskCounts.taskId))
    .leftJoin(commentCounts, eq(task.id, commentCounts.taskId))
    .leftJoin(attachmentCounts, eq(task.id, attachmentCounts.taskId))
    .leftJoin(taskLabelsSubquery, eq(task.id, taskLabelsSubquery.taskId))
    .where(and(...conditions))
    .orderBy(asc(task.position), asc(task.id));

  let subtasksByTask: Map<string, (typeof subtask.$inferSelect)[]> | null = null;
  if (c.req.query("include") === "subtasks") {
    subtasksByTask = new Map();
    if (tasks.length > 0) {
      const rows = await db
        .select(getTableColumns(subtask))
        .from(subtask)
        .innerJoin(task, eq(subtask.taskId, task.id))
        .where(eq(task.projectId, projectId))
        .orderBy(asc(subtask.position), asc(subtask.id));
      for (const row of rows) {
        const list = subtasksByTask.get(row.taskId);
        if (list) list.push(row);
        else subtasksByTask.set(row.taskId, [row]);
      }
    }
  }

  const tasksWithLabels = tasks.map((t) => {
    const { labelsJson, ...row } = t;
    let labels: TaskLabelInfo[] = [];
    if (labelsJson) {
      try {
        labels = JSON.parse(labelsJson) as TaskLabelInfo[];
      } catch {
        labels = [];
      }
    }
    const withLabels = { ...serializeTask(row), labels };
    return subtasksByTask
      ? { ...withLabels, subtasks: subtasksByTask.get(t.id) ?? [] }
      : withLabels;
  });

  return c.json({ tasks: tasksWithLabels });
}

async function loadTaskDetail(db: Database, taskId: string) {
  const [taskResult, subtasks, [{ value: commentCount }], taskLabels] = await db.batch([
    db.select().from(task).where(eq(task.id, taskId)).limit(1),
    db
      .select()
      .from(subtask)
      .where(eq(subtask.taskId, taskId))
      .orderBy(asc(subtask.position), asc(subtask.id)),
    db.select({ value: count() }).from(comment).where(eq(comment.taskId, taskId)),
    db
      .select({
        id: label.id,
        name: label.name,
        color: label.color,
      })
      .from(taskLabel)
      .innerJoin(label, eq(taskLabel.labelId, label.id))
      .where(eq(taskLabel.taskId, taskId)),
  ] as const);

  const foundTask = taskResult[0];
  if (!foundTask) return null;

  return {
    ...serializeTask(foundTask),
    subtasks,
    commentCount,
    labels: taskLabels,
  };
}

export async function getTask(c: Context<AppEnv>) {
  const detail = await loadTaskDetail(c.get("db"), requireParam(c, "taskId"));
  if (!detail) {
    return errorResponse(c, "Task not found", 404);
  }
  return c.json({ task: detail });
}

async function descriptionConflict(c: Context<AppEnv>, taskId: string) {
  const current = await loadTaskDetail(c.get("db"), taskId);
  if (!current) {
    return errorResponse(c, "Task not found", 404);
  }
  return errorResponse(c, "The description changed since this edit was made", 409, {
    code: WRITE_ERROR_CODES.descriptionConflict,
    task: current,
  });
}

const LOGGED_DATES = [
  { field: "startDate", changed: "start_date_changed", removed: "start_date_removed" },
  { field: "dueDate", changed: "due_date_changed", removed: "due_date_removed" },
] as const;

export async function updateTask(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const taskId = requireParam(c, "taskId");
  const body = validJson(c, updateTaskSchema);

  const [currentTask] = await db.select().from(task).where(eq(task.id, taskId)).limit(1);

  if (!currentTask) {
    return errorResponse(c, "Task not found", 404);
  }

  if (body.startDate !== undefined || body.dueDate !== undefined) {
    const effectiveStart =
      body.startDate !== undefined
        ? body.startDate
        : (currentTask.startDate?.toISOString() ?? null);
    const effectiveDue =
      body.dueDate !== undefined ? body.dueDate : (currentTask.dueDate?.toISOString() ?? null);

    const rangeError = dateRangeError(effectiveStart, effectiveDue);
    if (rangeError) {
      return errorResponse(c, rangeError, 400);
    }
  }

  if (
    body.assigneeId !== undefined &&
    body.assigneeId !== null &&
    body.assigneeId !== currentTask.assigneeId &&
    body.assigneeId !== user.id &&
    !(await canUserBeAssigned(db, currentTask.projectId, body.assigneeId))
  ) {
    return errorResponse(c, ASSIGNEE_NOT_ASSIGNABLE_MESSAGE, 400);
  }

  const now = new Date();

  const updateData = {
    updatedAt: now,
    ...(body.title !== undefined && { title: body.title }),
    ...(body.description !== undefined && { description: body.description }),
    ...(body.assigneeId !== undefined && { assigneeId: body.assigneeId }),
    ...(body.priority !== undefined && { priority: body.priority }),
    ...(body.startDate !== undefined && {
      startDate: body.startDate ? new Date(body.startDate) : null,
    }),
    ...(body.dueDate !== undefined && { dueDate: body.dueDate ? new Date(body.dueDate) : null }),
    ...(body.cost !== undefined && { cost: body.cost }),
    ...(body.icon !== undefined && { icon: body.icon }),
    ...(body.coverImagePosition !== undefined && { coverImagePosition: body.coverImagePosition }),
    ...(body.recurrenceRule !== undefined && {
      recurrenceRule: body.recurrenceRule ? JSON.stringify(body.recurrenceRule) : null,
    }),
    ...(body.recurrenceRule !== undefined &&
      body.recurrenceRule !== null &&
      !currentTask.recurrenceSeriesId && {
        recurrenceSeriesId: crypto.randomUUID(),
      }),
  };

  const descriptionBase =
    body.descriptionBase !== undefined && body.description !== undefined
      ? (body.descriptionBase ?? "")
      : null;
  const [updated] = await db
    .update(task)
    .set(updateData)
    .where(
      descriptionBase === null
        ? eq(task.id, taskId)
        : and(eq(task.id, taskId), sql`COALESCE(${task.description}, '') = ${descriptionBase}`)
    )
    .returning();

  if (!updated) {
    return descriptionConflict(c, taskId);
  }

  {
    const updateApiTokenId = c.get("apiToken")?.id ?? null;
    const activities: ActivityEntry[] = [];

    if (body.assigneeId !== undefined && body.assigneeId !== currentTask.assigneeId) {
      activities.push({
        taskId,
        actorId: user.id,
        action: body.assigneeId ? "assigned" : "unassigned",
        field: "assigneeId",
        oldValue: currentTask.assigneeId,
        newValue: body.assigneeId,
        apiTokenId: updateApiTokenId,
      });
    }
    if (body.priority !== undefined && body.priority !== currentTask.priority) {
      activities.push({
        taskId,
        actorId: user.id,
        action: "priority_changed",
        field: "priority",
        oldValue: currentTask.priority,
        newValue: body.priority,
        apiTokenId: updateApiTokenId,
      });
    }
    if (body.title !== undefined && body.title !== currentTask.title) {
      activities.push({
        taskId,
        actorId: user.id,
        action: "title_changed",
        field: "title",
        oldValue: currentTask.title,
        newValue: body.title,
        apiTokenId: updateApiTokenId,
      });
    }
    for (const { field, changed, removed } of LOGGED_DATES) {
      if (body[field] === undefined) continue;
      const oldValue = currentTask[field]?.toISOString() ?? null;
      const newValue = updated[field]?.toISOString() ?? null;
      if (oldValue !== newValue) {
        activities.push({
          taskId,
          actorId: user.id,
          action: newValue ? changed : removed,
          field,
          oldValue,
          newValue,
          apiTokenId: updateApiTokenId,
        });
      }
    }
    if (body.description !== undefined && body.description !== currentTask.description) {
      activities.push({
        taskId,
        actorId: user.id,
        action: "description_updated",
        field: "description",
        apiTokenId: updateApiTokenId,
      });
    }
    if (body.recurrenceRule !== undefined) {
      const oldRule = currentTask.recurrenceRule;
      const newRule = body.recurrenceRule ? JSON.stringify(body.recurrenceRule) : null;
      if (oldRule !== newRule) {
        activities.push({
          taskId,
          actorId: user.id,
          action: body.recurrenceRule ? "recurrence_changed" : "recurrence_removed",
          field: "recurrenceRule",
          apiTokenId: updateApiTokenId,
        });
      }
    }

    const assigneeForNotification =
      body.assigneeId !== undefined && body.assigneeId !== currentTask.assigneeId
        ? body.assigneeId
        : null;
    const taskTitle = currentTask.title;
    const projectId = currentTask.projectId;

    if (activities.length > 0 || assigneeForNotification) {
      deferWork(c, async () => {
        if (activities.length > 0) {
          await logActivityBatch(db, activities);
        }
        if (assigneeForNotification) {
          await createNotification(db, {
            userId: assigneeForNotification,
            type: "task_assigned",
            title: `You were assigned to "${taskTitle}"`,
            actorId: user.id,
            projectId,
            taskId,
          });
        }
      });
    }
  }

  {
    const updatedEnrichment = await resolveTaskEnrichment(db, updated);
    const data = buildTaskEventData(updated, updatedEnrichment);
    const changes = computeChanges(
      currentTask as Record<string, unknown>,
      updated as Record<string, unknown>,
      [
        "title",
        "description",
        "assigneeId",
        "priority",
        "startDate",
        "dueDate",
        "cost",
        "icon",
        "coverImagePosition",
        "recurrenceRule",
      ]
    );

    if (changes?.assigneeId) {
      const [prevUser, nextUser] = await Promise.all([
        resolveUser(db, changes.assigneeId.from as string | null),
        resolveUser(db, changes.assigneeId.to as string | null),
      ]);
      changes.assignee = { from: prevUser, to: nextUser };
    }

    const additionalEvents = detectAdditionalEvents(
      "task.updated",
      currentTask as Record<string, unknown>,
      updated as Record<string, unknown>
    );
    dispatchWebhook(c, currentProjectTarget(c), [
      { event: "task.updated", data, changes },
      ...additionalEvents.map((evt) => ({ event: evt, data, changes })),
    ]);
  }

  return c.json({ task: serializeTask(updated) });
}

export async function deleteTask(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskId = requireParam(c, "taskId");

  const [found] = await db.select().from(task).where(eq(task.id, taskId)).limit(1);

  if (!found) {
    return errorResponse(c, "Task not found", 404);
  }

  await db.delete(task).where(eq(task.id, taskId));

  const deletedEnrichment = await resolveTaskEnrichment(db, found);
  dispatchWebhook(c, currentProjectTarget(c), [
    { event: "task.deleted", data: buildTaskEventData(found, deletedEnrichment) },
  ]);

  return c.json({ ok: true });
}
