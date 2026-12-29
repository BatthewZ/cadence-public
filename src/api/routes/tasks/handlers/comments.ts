import { and, asc, eq } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../../db/schema/auth";
import { comment, task } from "../../../../db/schema/task";
import { createCommentSchema, updateCommentSchema } from "../../../../shared/schemas/comment";
import type { AppEnv } from "../../../env";
import { currentProjectAccess } from "../../../lib/access";
import { clientIdConflict } from "../../../lib/client-id";
import { errorResponse } from "../../../lib/error-response";
import { logError } from "../../../lib/log-path";
import { parseMentions } from "../../../lib/mentions";
import { createNotifications } from "../../../lib/notifications";
import {
  compoundCursorCondition,
  computeCompoundNextCursor,
  parseCompoundCursor,
  parseCursorParams,
} from "../../../lib/pagination";
import { requireParam } from "../../../lib/params";
import { validJson } from "../../../lib/validated";
import { currentProjectTarget, dispatchWebhook } from "../../../lib/webhook-payloads";
import { logActivity } from "../log-activity";

export async function createComment(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const taskId = requireParam(c, "taskId");
  const body = validJson(c, createCommentSchema);

  const idConflict = await clientIdConflict(c, comment, body.id);
  if (idConflict) return idConflict;

  const id = body.id ?? crypto.randomUUID();
  const now = new Date();

  const newComment = {
    id,
    taskId,
    authorId: user.id,
    body: body.body,
    createdAt: now,
    updatedAt: now,
  };

  await db.batch([
    db.insert(comment).values(newComment),
    db.update(task).set({ updatedAt: now }).where(eq(task.id, taskId)),
  ] as const);

  try {
    const [parentTask] = await db
      .select({ title: task.title, projectId: task.projectId })
      .from(task)
      .where(eq(task.id, taskId))
      .limit(1);

    if (parentTask) {
      const mentionedUserIds = await parseMentions(db, body.body, parentTask.projectId);
      if (mentionedUserIds.length > 0) {
        await createNotifications(db, mentionedUserIds, {
          type: "task_comment_mention",
          title: `${user.name} mentioned you in a comment on "${parentTask.title}"`,
          body: body.body.substring(0, 200),
          actorId: user.id,
          projectId: parentTask.projectId,
          taskId,
          commentId: id,
        });
      }
    }
  } catch (error) {
    logError(
      "Failed to process mentions or notifications for createComment",
      { taskId, userId: user.id, commentId: id },
      error,
      c
    );
  }

  try {
    await logActivity(db, {
      taskId,
      actorId: user.id,
      action: "comment_added",
      newValue: body.body.substring(0, 100),
      apiTokenId: c.get("apiToken")?.id ?? null,
    });
  } catch (error) {
    logError(
      "Failed to log activity for createComment",
      { taskId, userId: user.id, commentId: id },
      error,
      c
    );
  }

  dispatchWebhook(c, currentProjectTarget(c), [
    {
      event: "task.comment_created",
      data: {
        id: newComment.id,
        taskId: newComment.taskId,
        authorId: newComment.authorId,
        author: { id: user.id, name: user.name, email: user.email },
        body: newComment.body,
        createdAt: newComment.createdAt.toISOString(),
        updatedAt: newComment.updatedAt.toISOString(),
      },
    },
  ]);

  return c.json({ comment: { ...newComment, authorName: user.name } }, 201);
}

export async function updateComment(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const commentId = requireParam(c, "commentId");
  const body = validJson(c, updateCommentSchema);

  const [found] = await db
    .select({ taskId: comment.taskId, authorId: comment.authorId })
    .from(comment)
    .where(eq(comment.id, commentId))
    .limit(1);
  if (!found) return errorResponse(c, "Not found", 404);
  if (found.authorId !== user.id) return errorResponse(c, "Forbidden", 403);

  const now = new Date();

  const [[updated]] = await db.batch([
    db
      .update(comment)
      .set({ body: body.body, updatedAt: now })
      .where(eq(comment.id, commentId))
      .returning(),
    db.update(task).set({ updatedAt: now }).where(eq(task.id, found.taskId)),
  ] as const);

  try {
    await logActivity(db, {
      taskId: found.taskId,
      actorId: user.id,
      action: "comment_updated",
      apiTokenId: c.get("apiToken")?.id ?? null,
    });
  } catch (error) {
    logError(
      "Failed to log activity for updateComment",
      { taskId: found.taskId, userId: user.id, commentId },
      error,
      c
    );
  }

  return c.json({ comment: { ...updated, authorName: user.name } });
}

export async function deleteComment(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const commentId = requireParam(c, "commentId");

  const [found] = await db
    .select({ taskId: comment.taskId, authorId: comment.authorId })
    .from(comment)
    .where(eq(comment.id, commentId))
    .limit(1);
  if (!found) return errorResponse(c, "Not found", 404);
  if (found.authorId !== user.id && currentProjectAccess(c).role !== "admin") {
    return errorResponse(c, "Forbidden", 403);
  }

  const now = new Date();
  await db.batch([
    db.delete(comment).where(eq(comment.id, commentId)),
    db.update(task).set({ updatedAt: now }).where(eq(task.id, found.taskId)),
  ] as const);

  try {
    await logActivity(db, {
      taskId: found.taskId,
      actorId: user.id,
      action: "comment_deleted",
      apiTokenId: c.get("apiToken")?.id ?? null,
    });
  } catch (error) {
    logError(
      "Failed to log activity for deleteComment",
      { taskId: found.taskId, userId: user.id, commentId },
      error,
      c
    );
  }

  return c.json({ ok: true });
}

export async function listComments(c: Context<AppEnv>) {
  const db = c.get("db");
  const taskId = requireParam(c, "taskId");

  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 20, maxLimit: 100 });

  const conditions = [eq(comment.taskId, taskId)];
  const compound = parseCompoundCursor(cursor);
  if (compound) {
    conditions.push(compoundCursorCondition(compound, comment.createdAt, comment.id, "asc"));
  }

  const comments = await db
    .select({
      id: comment.id,
      taskId: comment.taskId,
      authorId: comment.authorId,
      authorName: userTable.name,
      body: comment.body,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
    })
    .from(comment)
    .leftJoin(userTable, eq(comment.authorId, userTable.id))
    .where(and(...conditions))
    .orderBy(asc(comment.createdAt), asc(comment.id))
    .limit(limit);

  const nextCursor = computeCompoundNextCursor(
    comments,
    limit,
    (r) => r.createdAt,
    (r) => r.id
  );

  return c.json({
    comments: comments.map((r) => ({
      ...r,
      authorName: r.authorName ?? "Unknown",
    })),
    nextCursor,
  });
}
