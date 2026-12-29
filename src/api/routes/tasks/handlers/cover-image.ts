import { eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../../db";
import { task } from "../../../../db/schema/task";
import type { AppEnv } from "../../../env";
import type { CoverSourceUpdate } from "../../../lib/cover-image";
import {
  handleApplyUnsplashCover,
  handleDeleteCover,
  handleUploadCover,
} from "../../../lib/cover-image";
import { requireParam } from "../../../lib/params";

function taskCoverEntity(taskId: string) {
  return async (db: Database) => {
    const [found] = await db
      .select({
        id: task.id,
        coverImageKey: task.coverImageKey,
        coverUnsplash: task.coverUnsplash,
      })
      .from(task)
      .where(eq(task.id, taskId))
      .limit(1);
    return found ?? null;
  };
}

async function writeTaskCover(
  db: Database,
  taskId: string,
  cover: CoverSourceUpdate,
  updatedAt: Date
) {
  await db
    .update(task)
    .set({ ...cover, updatedAt })
    .where(eq(task.id, taskId));
}

export async function uploadTaskCover(c: Context<AppEnv>) {
  const taskId = requireParam(c, "taskId");
  return handleUploadCover(c, {
    purpose: "task-cover",
    getEntity: taskCoverEntity(taskId),
    setEntityCover: (db, cover, updatedAt) => writeTaskCover(db, taskId, cover, updatedAt),
  });
}

export async function applyTaskUnsplashCover(c: Context<AppEnv>) {
  const taskId = requireParam(c, "taskId");
  return handleApplyUnsplashCover(c, {
    purpose: "task-cover",
    getEntity: taskCoverEntity(taskId),
    setEntityCover: (db, cover, updatedAt) => writeTaskCover(db, taskId, cover, updatedAt),
  });
}

export async function deleteTaskCover(c: Context<AppEnv>) {
  const taskId = requireParam(c, "taskId");
  return handleDeleteCover(c, {
    purpose: "task-cover",
    entityLabel: "task",
    getEntity: taskCoverEntity(taskId),
    setEntityCover: (db, cover, updatedAt) => writeTaskCover(db, taskId, cover, updatedAt),
  });
}
