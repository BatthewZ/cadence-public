import { and, count, eq, ne, sql } from "drizzle-orm";
import type { Context } from "hono";

import { label, taskLabel } from "../../../db/schema/label";
import { project } from "../../../db/schema/project";
import { createLabelSchema, updateLabelSchema } from "../../../shared/schemas/label";
import { MAX_LABELS_PER_PROJECT } from "../../../shared/schemas/label";
import type { AppEnv } from "../../env";
import { clientIdConflict } from "../../lib/client-id";
import { errorResponse } from "../../lib/error-response";
import { requireParam, requireParams } from "../../lib/params";
import { validJson } from "../../lib/validated";
import { visibleProjectsFilter } from "../../middleware/authorize";

export async function createLabel(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");
  const body = validJson(c, createLabelSchema);

  const [countResult, duplicateResult] = await db.batch([
    db.select({ value: count() }).from(label).where(eq(label.projectId, projectId)),
    db
      .select({ id: label.id })
      .from(label)
      .where(and(eq(label.projectId, projectId), sql`LOWER(${label.name}) = LOWER(${body.name})`))
      .limit(1),
  ] as const);

  if (countResult[0].value >= MAX_LABELS_PER_PROJECT) {
    return errorResponse(c, `Maximum of ${MAX_LABELS_PER_PROJECT} labels per project reached`, 400);
  }

  if (duplicateResult[0]) {
    return errorResponse(c, "A label with this name already exists in the project", 409);
  }

  const idConflict = await clientIdConflict(c, label, body.id);
  if (idConflict) return idConflict;

  const id = body.id ?? crypto.randomUUID();
  const now = new Date();

  const newLabel = {
    id,
    projectId,
    name: body.name,
    color: body.color,
    createdAt: now,
  };

  await db.batch([
    db.insert(label).values(newLabel),
    db.update(project).set({ updatedAt: now }).where(eq(project.id, projectId)),
  ] as const);

  return c.json({ label: newLabel }, 201);
}

export async function listLabels(c: Context<AppEnv>) {
  const db = c.get("db");
  const projectId = requireParam(c, "projectId");

  const labels = await db
    .select({
      id: label.id,
      projectId: label.projectId,
      name: label.name,
      color: label.color,
      createdAt: label.createdAt,
      taskCount: sql<number>`COALESCE(${db
        .select({ cnt: count() })
        .from(taskLabel)
        .where(eq(taskLabel.labelId, label.id))}, 0)`.as("taskCount"),
    })
    .from(label)
    .where(eq(label.projectId, projectId))
    .orderBy(label.name);

  return c.json({ labels });
}

export async function listWorkspaceLabels(c: Context<AppEnv>) {
  const workspaceId = requireParam(c, "workspaceId");

  const labels = await c
    .get("db")
    .select({
      name: sql<string>`MIN(${label.name})`.as("name"),
      color: sql<string>`MIN(${label.color})`.as("color"),
    })
    .from(label)
    .innerJoin(project, eq(project.id, label.projectId))
    .where(
      and(
        eq(project.workspaceId, workspaceId),
        eq(project.status, "active"),
        visibleProjectsFilter(c, project.id)
      )
    )
    .groupBy(sql`LOWER(${label.name})`)
    .orderBy(sql`LOWER(${label.name})`);

  return c.json({ labels });
}

export async function updateLabel(c: Context<AppEnv>) {
  const db = c.get("db");
  const { projectId, labelId } = requireParams(c, "projectId", "labelId");
  const body = validJson(c, updateLabelSchema);

  const [existingResult, duplicateResult] = await db.batch([
    db
      .select()
      .from(label)
      .where(and(eq(label.id, labelId), eq(label.projectId, projectId)))
      .limit(1),
    db
      .select({ id: label.id })
      .from(label)
      .where(
        and(
          eq(label.projectId, projectId),
          ne(label.id, labelId),
          sql`LOWER(${label.name}) = LOWER(${body.name ?? ""})`
        )
      )
      .limit(1),
  ] as const);

  const existing = existingResult[0];
  if (!existing) {
    return errorResponse(c, "Label not found", 404);
  }

  if (body.name !== existing.name && duplicateResult[0]) {
    return errorResponse(c, "A label with this name already exists in the project", 409);
  }

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) updates.name = body.name;
  if (body.color !== undefined) updates.color = body.color;

  if (Object.keys(updates).length > 0) {
    const now = new Date();
    const [[updated]] = await db.batch([
      db.update(label).set(updates).where(eq(label.id, labelId)).returning(),
      db.update(project).set({ updatedAt: now }).where(eq(project.id, projectId)),
    ] as const);

    return c.json({ label: updated });
  }

  return c.json({ label: existing });
}

export async function deleteLabel(c: Context<AppEnv>) {
  const db = c.get("db");
  const { projectId, labelId } = requireParams(c, "projectId", "labelId");

  const [deleted] = await db
    .delete(label)
    .where(and(eq(label.id, labelId), eq(label.projectId, projectId)))
    .returning({ id: label.id });

  if (!deleted) {
    return errorResponse(c, "Label not found", 404);
  }

  await db.update(project).set({ updatedAt: new Date() }).where(eq(project.id, projectId));

  return c.json({ ok: true, deletedId: labelId });
}
