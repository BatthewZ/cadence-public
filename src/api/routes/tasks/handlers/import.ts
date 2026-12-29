import { and, desc, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";

import type { CompleteRow } from "../../../../db/complete-row";
import { task, taskGroup } from "../../../../db/schema/task";
import { generateKeyBetween } from "../../../../shared/lib/fractional-index";
import { importTasksSchema } from "../../../../shared/schemas/task";
import type { AppEnv } from "../../../env";
import { chunkIds, insertStatements } from "../../../lib/d1-limits";
import { deferWork } from "../../../lib/defer";
import { errorResponse } from "../../../lib/error-response";
import { requireParam } from "../../../lib/params";
import { retryOnPositionConflict } from "../../../lib/position-conflict";
import { validJson } from "../../../lib/validated";
import { logActivityBatch } from "../log-activity";

export async function importTasks(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, importTasksSchema);

  const [group] = await db
    .select()
    .from(taskGroup)
    .where(and(eq(taskGroup.id, body.taskGroupId), eq(taskGroup.projectId, projectId)))
    .limit(1);

  if (!group) {
    return errorResponse(c, "Task group not found in this project", 404);
  }

  const apiTokenId = c.get("apiToken")?.id ?? null;
  const total = body.tasks.length;

  const { createdRows, skipped } = await retryOnPositionConflict(async () => {
    const incomingUids = [
      ...new Set(
        body.tasks.map((t) => t.sourceUid).filter((uid): uid is string => typeof uid === "string")
      ),
    ];

    const existingUids = new Set<string>();
    for (const uids of chunkIds(incomingUids, 1)) {
      const rows = await db
        .select({ sourceUid: task.sourceUid })
        .from(task)
        .where(and(eq(task.projectId, projectId), inArray(task.sourceUid, uids)));
      for (const row of rows) {
        if (row.sourceUid) existingUids.add(row.sourceUid);
      }
    }

    const seenInPayload = new Set<string>();
    const toCreate: typeof body.tasks = [];
    let skippedCount = 0;

    for (const item of body.tasks) {
      if (item.sourceUid) {
        if (existingUids.has(item.sourceUid) || seenInPayload.has(item.sourceUid)) {
          skippedCount++;
          continue;
        }
        seenInPayload.add(item.sourceUid);
      }
      toCreate.push(item);
    }

    if (toCreate.length === 0) {
      return { createdRows: [], skipped: skippedCount };
    }

    const [lastTaskRow] = await db
      .select({ position: task.position })
      .from(task)
      .where(eq(task.taskGroupId, body.taskGroupId))
      .orderBy(desc(task.position))
      .limit(1);

    let prevPosition: string | null = lastTaskRow?.position ?? null;
    const now = new Date();
    const isCompleted = group.isCompletionGroup;

    const rows = toCreate.map((item): CompleteRow<typeof task> => {
      const position: string = generateKeyBetween(prevPosition, null);
      prevPosition = position;
      return {
        id: crypto.randomUUID(),
        projectId,
        taskGroupId: body.taskGroupId,
        title: item.title,
        description: item.description ?? null,
        assigneeId: null,
        priority: "none",
        completed: isCompleted,
        completedAt: isCompleted ? now : null,
        completedBy: isCompleted ? user.id : null,
        startDate: item.startDate ? new Date(item.startDate) : null,
        dueDate: item.dueDate ? new Date(item.dueDate) : null,
        cost: null,
        icon: null,
        coverImageKey: null,
        coverImagePosition: null,
        coverUnsplash: null,
        recurrenceRule: null,
        recurrenceParentId: null,
        recurrenceSeriesId: null,
        sourceUid: item.sourceUid ?? null,
        position,
        createdAt: now,
        updatedAt: now,
      };
    });

    const [first, ...rest] = insertStatements(db, task, rows);
    await db.batch([first, ...rest]);

    return { createdRows: rows, skipped: skippedCount };
  });

  if (createdRows.length > 0) {
    deferWork(c, () =>
      logActivityBatch(
        db,
        createdRows.map((row) => ({
          taskId: row.id,
          actorId: user.id,
          action: "created",
          newValue: "Imported",
          apiTokenId,
        }))
      )
    );
  }

  return c.json({ created: createdRows.length, skipped, total }, 201);
}
