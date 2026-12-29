import { z } from "@hono/zod-openapi";

import { unsplashSearchResponseSchema } from "../unsplash";
import { unsplashPhotoSchema } from "./covers";
import { apiErrorResponseSchema } from "./errors";

export const unsplashPhotosResponseSchema = z
  .object({ ...unsplashSearchResponseSchema.shape, results: z.array(unsplashPhotoSchema) })
  .openapi("UnsplashPhotosResponse");

export const unsplashRefusedResponseSchema = apiErrorResponseSchema
  .extend({
    upstreamStatus: z.number().int().optional().openapi({
      description: "The status Unsplash answered with. Absent when it couldn't be reached.",
    }),
  })
  .openapi("UnsplashRefusedResponse");
