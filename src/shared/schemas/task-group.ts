import { z } from "zod";

import { MAX_FILTER_IDS } from "../constants/limits";
import { clientIdSchema } from "./client-id";

export const createTaskGroupSchema = z.object({
  id: clientIdSchema,
  name: z.string().min(1, "Name is required").max(100),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a valid hex color")
    .optional(),
});

export const updateTaskGroupSchema = z.object({
  name: z.string().min(1, "Name is required").max(100).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a valid hex color")
    .optional()
    .nullable(),
  isCompletionGroup: z.boolean().optional(),
});

export const reorderTaskGroupSchema = z.object({
  position: z.string().min(1, "Position is required"),
});

export const workspaceTaskGroupsQuerySchema = z.object({
  projectIds: z
    .string()
    .min(1, "projectIds is required")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
    .pipe(z.array(z.string().min(1)).min(1).max(MAX_FILTER_IDS)),
});

export type CreateTaskGroupInput = z.infer<typeof createTaskGroupSchema>;
export type UpdateTaskGroupInput = z.infer<typeof updateTaskGroupSchema>;
export type ReorderTaskGroupInput = z.infer<typeof reorderTaskGroupSchema>;
export type WorkspaceTaskGroupsQuery = z.infer<typeof workspaceTaskGroupsQuerySchema>;
