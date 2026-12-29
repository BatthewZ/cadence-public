import { z } from "@hono/zod-openapi";

import { savedViewStateSchema } from "../saved-view";
import { isoTimestamp } from "./fields";

const savedViewSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    creatorId: z.string(),
    name: z.string(),
    state: savedViewStateSchema,
    position: z.string().openapi({
      description: "Fractional index that sorts the caller's views, oldest first",
    }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("SavedView");

export const listSavedViewsResponseSchema = z
  .object({ views: z.array(savedViewSchema) })
  .openapi("ListSavedViewsResponse");

export const savedViewResponseSchema = z
  .object({ view: savedViewSchema })
  .openapi("SavedViewResponse");

export const deleteSavedViewResponseSchema = z
  .object({ ok: z.literal(true), deletedId: z.string() })
  .openapi("DeleteSavedViewResponse");
