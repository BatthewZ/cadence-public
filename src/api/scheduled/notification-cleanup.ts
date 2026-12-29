import { eq, lt } from "drizzle-orm";

import type { Database } from "../../db";
import { notification } from "../../db/schema/notification";
import { daysAgo, deleteWhere, runPolicies } from "./retention";

const READ_RETENTION_DAYS = 30;
const UNREAD_RETENTION_DAYS = 90;

export async function cleanupNotifications(db: Database): Promise<number> {
  const deleteOlderThan = (days: number, read: boolean) =>
    deleteWhere(
      db,
      notification,
      eq(notification.read, read),
      lt(notification.createdAt, daysAgo(days))
    );

  return runPolicies({
    read: () => deleteOlderThan(READ_RETENTION_DAYS, true),
    unread: () => deleteOlderThan(UNREAD_RETENTION_DAYS, false),
  });
}
