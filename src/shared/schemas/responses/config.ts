import { z } from "@hono/zod-openapi";

export const configResponseSchema = z
  .object({
    features: z.object({
      unsplash: z.boolean().openapi({
        description:
          "Whether this server has an Unsplash key. When false, the `/unsplash` endpoints answer 503.",
      }),
    }),
  })
  .openapi("ConfigResponse");
