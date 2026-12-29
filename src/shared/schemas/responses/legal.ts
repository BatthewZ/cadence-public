import { z } from "@hono/zod-openapi";

export const tosStatusResponseSchema = z
  .object({
    accepted: z.boolean().openapi({
      description:
        "Whether the caller has accepted `currentVersion`. An older version doesn't count.",
    }),
    currentVersion: z.string().openapi({
      description: "The version to send to `POST /legal/accept-tos`.",
      example: "1.0",
    }),
  })
  .openapi("TosStatusResponse");

export const acceptTosResponseSchema = z
  .object({ accepted: z.literal(true) })
  .openapi("AcceptTosResponse");
