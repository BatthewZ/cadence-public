import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import type { SavedViewState } from "../../shared/schemas/saved-view";
import { user } from "./auth";
import { project } from "./project";

export const savedView = sqliteTable(
  "saved_view",
  {
    id: text("id").primaryKey(),
    projectId: text("projectId")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    creatorId: text("creatorId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    state: text("state", { mode: "json" }).$type<SavedViewState>().notNull(),
    position: text("position").notNull(),
    createdAt: integer("createdAt", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("saved_view_project_creator_idx").on(table.projectId, table.creatorId),
    uniqueIndex("saved_view_project_creator_name_idx").on(
      table.projectId,
      table.creatorId,
      table.name
    ),
  ]
);
