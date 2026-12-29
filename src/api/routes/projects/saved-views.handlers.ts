import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import type { Context } from "hono";

import { savedView } from "../../../db/schema/saved-view";
import { generateKeyBetween } from "../../../shared/lib/fractional-index";
import {
  createSavedViewSchema,
  MAX_SAVED_VIEWS_PER_PROJECT_USER,
  updateSavedViewSchema,
} from "../../../shared/schemas/saved-view";
import type { SavedView } from "../../../shared/types/api";
import type { AppEnv } from "../../env";
import { clientIdConflict } from "../../lib/client-id";
import { errorResponse } from "../../lib/error-response";
import { requireParam, requireParams } from "../../lib/params";
import { validJson } from "../../lib/validated";

type SavedViewRow = typeof savedView.$inferSelect;

function serializeSavedView(row: SavedViewRow): SavedView {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listSavedViews(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");
  const userId = c.get("user")!.id;

  const rows = await db
    .select()
    .from(savedView)
    .where(and(eq(savedView.projectId, projectId), eq(savedView.creatorId, userId)))
    .orderBy(asc(savedView.position));

  return c.json({ views: rows.map(serializeSavedView) });
}

export async function createSavedView(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");
  const userId = c.get("user")!.id;
  const body = validJson(c, createSavedViewSchema);

  const ownViews = and(eq(savedView.projectId, projectId), eq(savedView.creatorId, userId));

  const [countResult, duplicateResult, lastPositionResult] = await db.batch([
    db.select({ value: count() }).from(savedView).where(ownViews),
    db
      .select({ id: savedView.id })
      .from(savedView)
      .where(and(ownViews, sql`LOWER(${savedView.name}) = LOWER(${body.name})`))
      .limit(1),
    db
      .select({ position: savedView.position })
      .from(savedView)
      .where(ownViews)
      .orderBy(desc(savedView.position))
      .limit(1),
  ] as const);

  if (countResult[0].value >= MAX_SAVED_VIEWS_PER_PROJECT_USER) {
    return errorResponse(
      c,
      `Maximum of ${MAX_SAVED_VIEWS_PER_PROJECT_USER} saved views per project reached`,
      400
    );
  }

  if (duplicateResult[0]) {
    return errorResponse(c, "A saved view with this name already exists", 409);
  }

  const idConflict = await clientIdConflict(c, savedView, body.id);
  if (idConflict) return idConflict;

  const now = new Date();
  const [created] = await db
    .insert(savedView)
    .values({
      id: body.id ?? crypto.randomUUID(),
      projectId,
      creatorId: userId,
      name: body.name,
      state: body.state,
      position: generateKeyBetween(lastPositionResult[0]?.position ?? null, null),
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return c.json({ view: serializeSavedView(created) }, 201);
}

export async function updateSavedView(c: Context<AppEnv>) {
  const db = c.get("db");
  const { projectId, viewId } = requireParams(c, "projectId", "viewId");
  const userId = c.get("user")!.id;
  const body = validJson(c, updateSavedViewSchema);

  const ownView = and(
    eq(savedView.id, viewId),
    eq(savedView.projectId, projectId),
    eq(savedView.creatorId, userId)
  );

  const [existingResult, duplicateResult] = await db.batch([
    db.select().from(savedView).where(ownView).limit(1),
    db
      .select({ id: savedView.id })
      .from(savedView)
      .where(
        and(
          eq(savedView.projectId, projectId),
          eq(savedView.creatorId, userId),
          ne(savedView.id, viewId),
          sql`LOWER(${savedView.name}) = LOWER(${body.name ?? ""})`
        )
      )
      .limit(1),
  ] as const);

  const existing = existingResult[0];
  if (!existing) {
    return errorResponse(c, "Saved view not found", 404);
  }

  if (body.name !== existing.name && duplicateResult[0]) {
    return errorResponse(c, "A saved view with this name already exists", 409);
  }

  const updates: Partial<typeof savedView.$inferInsert> = {};
  if (body.name !== undefined) updates.name = body.name;
  if (body.state !== undefined) updates.state = body.state;

  if (Object.keys(updates).length === 0) {
    return c.json({ view: serializeSavedView(existing) });
  }

  updates.updatedAt = new Date();

  const [updated] = await db.update(savedView).set(updates).where(ownView).returning();

  return c.json({ view: serializeSavedView(updated) });
}

export async function deleteSavedView(c: Context<AppEnv>) {
  const db = c.get("db");
  const { projectId, viewId } = requireParams(c, "projectId", "viewId");
  const userId = c.get("user")!.id;

  const [deleted] = await db
    .delete(savedView)
    .where(
      and(
        eq(savedView.id, viewId),
        eq(savedView.projectId, projectId),
        eq(savedView.creatorId, userId)
      )
    )
    .returning({ id: savedView.id });

  if (!deleted) {
    return errorResponse(c, "Saved view not found", 404);
  }

  return c.json({ ok: true, deletedId: deleted.id });
}
