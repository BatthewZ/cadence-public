import { z } from "zod";

import { MAX_TEXT_LENGTH } from "../constants/limits";
import { clientIdSchema } from "./client-id";

export const createCommentSchema = z.object({
  id: clientIdSchema,
  body: z.string().min(1, "Comment body is required").max(MAX_TEXT_LENGTH),
});

export const updateCommentSchema = z.object({
  body: z.string().min(1, "Comment body is required").max(MAX_TEXT_LENGTH),
});

export const listCommentsQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 20))
    .pipe(z.number().int().min(1).max(100)),
  cursor: z.string().optional(),
});

export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type UpdateCommentInput = z.infer<typeof updateCommentSchema>;
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;
