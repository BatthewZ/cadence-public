import { z } from "@hono/zod-openapi";

import { isoTimestamp } from "./fields";

export const memberProfileSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    image: z.string().nullable().openapi({ description: "Avatar URL. Null when there is none." }),
  })
  .openapi("MemberProfile");

export const getMeResponseSchema = z
  .object({
    user: z
      .object({
        id: z.string(),
        name: z.string(),
        email: z.string(),
        emailVerified: z.boolean(),
        image: z.string().nullable().optional().openapi({
          description: "Avatar URL. Null or absent when there is none.",
        }),
        createdAt: isoTimestamp,
        updatedAt: isoTimestamp,
      })
      .openapi("CurrentUser"),
  })
  .openapi("GetMeResponse");
