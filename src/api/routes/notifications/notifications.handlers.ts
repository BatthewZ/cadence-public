import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, exists, isNull, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../db/schema/auth";
import { notification } from "../../../db/schema/notification";
import { project } from "../../../db/schema/project";
import type { AppEnv } from "../../env";
import { errorResponse } from "../../lib/error-response";
import {
  compoundCursorCondition,
  computeCompoundNextCursor,
  parseCompoundCursor,
  parseCursorParams,
} from "../../lib/pagination";
import { requireParam } from "../../lib/params";
import { tokenProjectScopeFilter, tokenWorkspaceScopeFilter } from "../../middleware/authorize";

function tokenNotificationScope(c: Context<AppEnv>): SQL | undefined {
  const token = c.get("apiToken");
  if (!token) return undefined;

  const db = c.get("db");
  const projectOwned = exists(
    db
      .select({ one: sql`1` })
      .from(project)
      .where(
        and(
          eq(project.id, notification.projectId),
          tokenWorkspaceScopeFilter(c, project.workspaceId),
          tokenProjectScopeFilter(c, project.id)
        )
      )
  );

  return or(
    projectOwned,
    and(
      isNull(notification.projectId),
      or(isNull(notification.workspaceId), tokenWorkspaceScopeFilter(c, notification.workspaceId))
    )
  );
}

export async function listNotifications(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;

  const unreadOnly = c.req.query("unreadOnly") === "true";
  const { limit, cursor } = parseCursorParams(c, { defaultLimit: 30, maxLimit: 100 });

  const conditions = [eq(notification.userId, user.id)];
  const patScope = tokenNotificationScope(c);
  if (patScope) {
    conditions.push(patScope);
  }
  if (unreadOnly) {
    conditions.push(eq(notification.read, false));
  }
  const after = parseCompoundCursor(cursor);
  if (after) {
    conditions.push(
      compoundCursorCondition(after, notification.createdAt, notification.id, "desc")
    );
  }

  const notifications = await db
    .select({
      id: notification.id,
      type: notification.type,
      title: notification.title,
      body: notification.body,
      read: notification.read,
      workspaceId: notification.workspaceId,
      projectId: notification.projectId,
      taskId: notification.taskId,
      commentId: notification.commentId,
      invitationId: notification.invitationId,
      actorId: notification.actorId,
      actorName: userTable.name,
      actorImage: userTable.image,
      createdAt: notification.createdAt,
      readAt: notification.readAt,
    })
    .from(notification)
    .leftJoin(userTable, eq(notification.actorId, userTable.id))
    .where(and(...conditions))
    .orderBy(desc(notification.createdAt), desc(notification.id))
    .limit(limit);

  const nextCursor = computeCompoundNextCursor(
    notifications,
    limit,
    (n) => n.createdAt,
    (n) => n.id
  );

  return c.json({ notifications, nextCursor });
}

export async function getUnreadCount(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;

  const [result] = await db
    .select({ count: count() })
    .from(notification)
    .where(
      and(eq(notification.userId, user.id), eq(notification.read, false), tokenNotificationScope(c))
    );

  return c.json({ count: result?.count ?? 0 });
}

export async function markAsRead(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = requireParam(c, "id");

  const [updated] = await db
    .update(notification)
    .set({ read: true, readAt: new Date() })
    .where(
      and(eq(notification.id, id), eq(notification.userId, user.id), tokenNotificationScope(c))
    )
    .returning({ id: notification.id });

  if (!updated) {
    return errorResponse(c, "Notification not found", 404);
  }

  return c.json({ ok: true });
}

export async function markAllAsRead(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;

  await db
    .update(notification)
    .set({ read: true, readAt: new Date() })
    .where(
      and(eq(notification.userId, user.id), eq(notification.read, false), tokenNotificationScope(c))
    );

  return c.json({ ok: true });
}

export async function deleteNotification(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const id = requireParam(c, "id");

  const [deleted] = await db
    .delete(notification)
    .where(
      and(eq(notification.id, id), eq(notification.userId, user.id), tokenNotificationScope(c))
    )
    .returning({ id: notification.id });

  if (!deleted) {
    return errorResponse(c, "Notification not found", 404);
  }

  return c.json({ ok: true });
}
