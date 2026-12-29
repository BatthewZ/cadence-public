import type { Database } from "../../db";
import { notification } from "../../db/schema/notification";
import type { NotificationType } from "../../shared/types/roles";
import { insertStatements, runBatches } from "./d1-limits";

interface CreateNotificationOpts {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string;
  actorId?: string;
  workspaceId?: string;
  projectId?: string;
  taskId?: string;
  commentId?: string;
  invitationId?: string;
}

export async function createNotification(
  db: Database,
  opts: CreateNotificationOpts
): Promise<void> {
  if (opts.actorId && opts.actorId === opts.userId) return;

  await db.insert(notification).values({
    id: crypto.randomUUID(),
    userId: opts.userId,
    type: opts.type,
    title: opts.title,
    body: opts.body ?? null,
    read: false,
    actorId: opts.actorId ?? null,
    workspaceId: opts.workspaceId ?? null,
    projectId: opts.projectId ?? null,
    taskId: opts.taskId ?? null,
    commentId: opts.commentId ?? null,
    invitationId: opts.invitationId ?? null,
    createdAt: new Date(),
  });
}

export async function createNotifications(
  db: Database,
  recipientIds: string[],
  opts: Omit<CreateNotificationOpts, "userId">
): Promise<void> {
  const createdAt = new Date();
  const rows = recipientIds
    .filter((userId) => userId !== opts.actorId)
    .map((userId) => ({
      id: crypto.randomUUID(),
      userId,
      type: opts.type,
      title: opts.title,
      body: opts.body ?? null,
      read: false,
      actorId: opts.actorId ?? null,
      workspaceId: opts.workspaceId ?? null,
      projectId: opts.projectId ?? null,
      taskId: opts.taskId ?? null,
      commentId: opts.commentId ?? null,
      invitationId: opts.invitationId ?? null,
      createdAt,
    }));

  await runBatches(db, insertStatements(db, notification, rows));
}
