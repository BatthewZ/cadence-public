import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { user } from "./auth";
import { workspace } from "./workspace";

export const calendarFeedToken = sqliteTable(
  "calendar_feed_token",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    workspaceId: text("workspaceId")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    tokenHash: text("tokenHash").notNull().unique(),

    createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
    lastUsedAt: integer("lastUsedAt", { mode: "timestamp" }),
  },
  (table) => [
    uniqueIndex("calendar_feed_token_user_workspace_unique").on(table.userId, table.workspaceId),
  ]
);

export type CalendarFeedToken = typeof calendarFeedToken.$inferSelect;
export type NewCalendarFeedToken = typeof calendarFeedToken.$inferInsert;
