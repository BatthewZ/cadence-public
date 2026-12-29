import { z } from "zod";

import { MAX_TITLE_LENGTH } from "../constants/limits";
import { clientIdSchema } from "./client-id";

export const createSubtaskSchema = z.object({
  id: clientIdSchema,
  title: z.string().min(1, "Title is required").max(MAX_TITLE_LENGTH),
});

export const updateSubtaskSchema = z.object({
  title: z.string().min(1, "Title is required").max(MAX_TITLE_LENGTH).optional(),
  completed: z.boolean().optional(),
  position: z.string().min(1).max(100).optional(),
});

export type CreateSubtaskInput = z.infer<typeof createSubtaskSchema>;
export type UpdateSubtaskInput = z.infer<typeof updateSubtaskSchema>;
