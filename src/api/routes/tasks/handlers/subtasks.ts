import { desc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { subtask, task } from "../../../../db/schema/task";
import { generateKeyBetween } from "../../../../shared/lib/fractional-index";
import { createSubtaskSchema, updateSubtaskSchema } from "../../../../shared/schemas/subtask";
import type { AppEnv } from "../../../env";
import { clientIdConflict } from "../../../lib/client-id";
import { errorResponse } from "../../../lib/error-response";
import { requireParam } from "../../../lib/params";
import {
  nextSiblingPosition,
  retryOnPositionConflict,
  writeClientPosition,
} from "../../../lib/position-conflict";
import { validJson } from "../../../lib/validated";

export async function createSubtask(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskId = requireParam(c, "taskId");
  const body = validJson(c, createSubtaskSchema);

  const idConflict = await clientIdConflict(c, subtask, body.id);
  if (idConflict) return idConflict;

  const id = body.id ?? crypto.randomUUID();
  const now = new Date();

  const newSubtask = await retryOnPositionConflict(async () => {
    const [lastSubtask] = await db
      .select({ position: subtask.position })
      .from(subtask)
      .where(eq(subtask.taskId, taskId))
      .orderBy(desc(subtask.position))
      .limit(1);

    const position = generateKeyBetween(lastSubtask?.position ?? null, null);

    const row = {
      id,
      taskId,
      title: body.title,
      completed: false,
      position,
      createdAt: now,
    };

    await db.batch([
      db.insert(subtask).values(row),
      db.update(task).set({ updatedAt: now }).where(eq(task.id, taskId)),
    ] as const);

    return row;
  });

  return c.json({ subtask: newSubtask }, 201);
}

export async function updateSubtask(c: Context<AppEnv>) {
  const db = c.get("db");
  const subtaskId = requireParam(c, "subtaskId");
  const body = validJson(c, updateSubtaskSchema);

  const [found] = await db
    .select({ taskId: subtask.taskId })
    .from(subtask)
    .where(eq(subtask.id, subtaskId))
    .limit(1);
  if (!found) return errorResponse(c, "Not found", 404);

  const updateData = {
    ...(body.title !== undefined && { title: body.title }),
    ...(body.completed !== undefined && { completed: body.completed }),
  };

  const now = new Date();
  const write = (position: string | undefined) =>
    db.batch([
      db
        .update(subtask)
        .set({ ...updateData, ...(position !== undefined && { position }) })
        .where(eq(subtask.id, subtaskId))
        .returning(),
      db.update(task).set({ updatedAt: now }).where(eq(task.id, found.taskId)),
    ] as const);

  const [[updated]] =
    body.position === undefined
      ? await write(undefined)
      : await writeClientPosition(
          body.position,
          nextSiblingPosition(db, subtask, eq(subtask.taskId, found.taskId), subtaskId),
          write
        );

  return c.json({ subtask: updated });
}

export async function deleteSubtask(c: Context<AppEnv>) {
  const db = c.get("db");
  const subtaskId = requireParam(c, "subtaskId");

  const [found] = await db
    .select({ taskId: subtask.taskId })
    .from(subtask)
    .where(eq(subtask.id, subtaskId))
    .limit(1);
  if (!found) return errorResponse(c, "Not found", 404);

  const now = new Date();
  await db.batch([
    db.delete(subtask).where(eq(subtask.id, subtaskId)),
    db.update(task).set({ updatedAt: now }).where(eq(task.id, found.taskId)),
  ] as const);

  return c.json({ ok: true });
}
