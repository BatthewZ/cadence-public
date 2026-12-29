import { z } from "@hono/zod-openapi";

import { WRITE_ERROR_CODES } from "../../constants/offline-sync";

export const apiErrorResponseSchema = z
  .object({
    error: z.string().openapi({ description: "Human-readable error message" }),
    requestId: z.string().optional().openapi({
      description:
        "Correlation id for the failing request. Surface this when filing a support ticket.",
    }),
    code: z.enum(Object.values(WRITE_ERROR_CODES)).optional().openapi({
      description:
        "Machine-readable reason, present on refusals a retrying client must tell apart from a plain error.",
    }),
  })
  .openapi("ApiErrorResponse");

export const rateLimitedResponseSchema = apiErrorResponseSchema
  .extend({
    retryAfter: z.number().int().positive().openapi({
      description: "Seconds until the limit resets. The same value as the Retry-After header.",
    }),
  })
  .openapi("RateLimitedResponse");

export const apiValidationErrorResponseSchema = z
  .object({
    error: z.literal("Validation failed"),
    details: z.array(
      z.object({
        path: z.string(),
        message: z.string(),
      })
    ),
  })
  .openapi("ApiValidationErrorResponse");
