import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { apiToken } from "./api-token";
import { user } from "./auth";
import { workspace } from "./workspace";

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspaceId")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    apiTokenId: text("apiTokenId").references(() => apiToken.id, {
      onDelete: "set null",
    }),
    resourceType: text("resourceType").notNull(),
    resourceId: text("resourceId"),
    action: text("action").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    metadata: text("metadata"),
    createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("audit_log_workspace_idx").on(table.workspaceId, table.createdAt),
    index("audit_log_token_idx").on(table.apiTokenId, table.createdAt),
    index("audit_log_resource_idx").on(table.resourceType, table.resourceId),
    index("audit_log_actor_idx").on(table.actorUserId, table.createdAt),
  ]
);

export type AuditLog = typeof auditLog.$inferSelect;
export type NewAuditLog = typeof auditLog.$inferInsert;
