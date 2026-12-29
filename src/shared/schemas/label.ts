import { z } from "zod";

import { clientIdSchema } from "./client-id";

export const LABEL_COLORS = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#6b7280",
  "#78716c",
] as const;

export const MAX_LABELS_PER_PROJECT = 50;
export const MAX_LABELS_PER_TASK = 10;

export const createLabelSchema = z.object({
  id: clientIdSchema,
  name: z.string().trim().min(1).max(30),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

export const updateLabelSchema = z.object({
  name: z.string().trim().min(1).max(30).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export const assignLabelSchema = z.object({
  labelId: z.string().min(1),
});

export type CreateLabelInput = z.infer<typeof createLabelSchema>;
export type UpdateLabelInput = z.infer<typeof updateLabelSchema>;
export type AssignLabelInput = z.infer<typeof assignLabelSchema>;

export interface TaskLabelInfo {
  id: string;
  name: string;
  color: string;
}
