import { z } from "@hono/zod-openapi";

import { isoTimestamp } from "./fields";

export const labelSchema = z
  .object({
    id: z.string(),
    projectId: z.uuid(),
    name: z.string(),
    color: z.string().openapi({ description: "Hex color code (e.g. #ef4444)" }),
    createdAt: isoTimestamp,
  })
  .openapi("Label");

export const labelWithCountSchema = labelSchema
  .extend({
    taskCount: z.number().int().nonnegative(),
  })
  .openapi("LabelWithCount");

export const listLabelsResponseSchema = z
  .object({
    labels: z.array(labelWithCountSchema),
  })
  .openapi("ListLabelsResponse");

export const workspaceLabelSchema = z
  .object({
    name: z.string(),
    color: z.string().openapi({ description: "Hex color code (e.g. #ef4444)" }),
  })
  .openapi("WorkspaceLabel");

export const listWorkspaceLabelsResponseSchema = z
  .object({
    labels: z.array(workspaceLabelSchema),
  })
  .openapi("ListWorkspaceLabelsResponse");

export const createLabelResponseSchema = z
  .object({
    label: labelSchema,
  })
  .openapi("CreateLabelResponse");

export const updateLabelResponseSchema = z
  .object({
    label: labelSchema,
  })
  .openapi("UpdateLabelResponse");

export const deleteLabelResponseSchema = z
  .object({
    ok: z.literal(true),
    deletedId: z.string(),
  })
  .openapi("DeleteLabelResponse");
