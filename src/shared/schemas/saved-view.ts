import { z } from "zod";

import { clientIdSchema } from "./client-id";

export const MAX_SAVED_VIEWS_PER_PROJECT_USER = 20;
export const SAVED_VIEW_MAX_PARAMS = 16;
export const SAVED_VIEW_MAX_PARAM_LENGTH = 500;

export const TASK_FILTER_PARAM_KEYS = [
  "assignee",
  "priority",
  "completed",
  "dueDateFrom",
  "dueDateTo",
  "noDueDate",
  "label",
] as const;

export const TASK_VIEW_PARAM_KEYS = [...TASK_FILTER_PARAM_KEYS, "groupBy"] as const;

export const MULTI_VALUE_PARAM_KEYS = ["assignee", "priority", "label"] as const;

export const savedViewStateSchema = z.object({
  tab: z.string().min(1).max(20),
  params: z
    .record(z.string().min(1).max(40), z.string().max(SAVED_VIEW_MAX_PARAM_LENGTH))
    .refine((p) => Object.keys(p).length <= SAVED_VIEW_MAX_PARAMS, "Too many view parameters"),
});

const savedViewNameSchema = z.string().trim().min(1).max(50);

export const createSavedViewSchema = z.object({
  id: clientIdSchema,
  name: savedViewNameSchema,
  state: savedViewStateSchema,
});

export const updateSavedViewSchema = z.object({
  name: savedViewNameSchema.optional(),
  state: savedViewStateSchema.optional(),
});

export type SavedViewState = z.infer<typeof savedViewStateSchema>;
export type CreateSavedViewInput = z.infer<typeof createSavedViewSchema>;
export type UpdateSavedViewInput = z.infer<typeof updateSavedViewSchema>;
