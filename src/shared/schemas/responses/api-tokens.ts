import { z } from "@hono/zod-openapi";

import { isoTimestamp } from "./fields";

export const apiTokenViewSchema = z
  .object({
    id: z.string(),
    userId: z.string().openapi({
      description: "Whose token it is. Requests made with it act as this person.",
    }),
    workspaceId: z.uuid().openapi({ description: "The only workspace the token works in." }),
    name: z.string().openapi({ example: "GitHub Actions deploy" }),
    tokenPrefix: z.string().openapi({
      description: "First 12 characters of the plaintext (safe to display).",
      example: "cdn_pat_a4kZ",
    }),
    scopes: z.array(z.string()).openapi({ example: ["task:read", "task:write"] }),
    projectScope: z.enum(["all", "selected"]),
    projectIds: z.array(z.string()).nullable().openapi({
      description: "The projects it is limited to. Null when `projectScope` is `all`.",
    }),
    lastUsedAt: isoTimestamp.nullable().openapi({ description: "Null if it was never used." }),
    expiresAt: isoTimestamp.nullable().openapi({
      description: "When it stops working. Rotating a token doesn't move this.",
    }),
    revokeAt: isoTimestamp.nullable().openapi({
      description: "When a rotated token stops working. Null if it wasn't rotated.",
    }),
    revokedAt: isoTimestamp.nullable().openapi({ description: "Null if it wasn't revoked." }),
    rotatedToId: z.string().nullable().openapi({
      description: "ID of the token that replaced this one when it was rotated.",
    }),
    createdAt: isoTimestamp,
    status: z.enum(["active", "rotating", "expired", "revoked"]).openapi({
      description:
        "`active` and `rotating` tokens work. A `rotating` one has a replacement and stops at `revokeAt`, when it becomes `revoked`.",
    }),
  })
  .openapi("ApiToken");

export const apiTokenWithPlaintextSchema = apiTokenViewSchema
  .extend({
    plaintext: z.string().openapi({
      description: "The secret. It is only ever in this reply, so store it at once.",
      example: "cdn_pat_a4kZ8x...",
    }),
  })
  .openapi("ApiTokenWithPlaintext");

export const listApiTokensResponseSchema = z
  .object({
    tokens: z.array(apiTokenViewSchema),
  })
  .openapi("ListApiTokensResponse");

export const getApiTokenResponseSchema = z
  .object({
    token: apiTokenViewSchema,
  })
  .openapi("GetApiTokenResponse");

export const createApiTokenResponseSchema = z
  .object({
    token: apiTokenWithPlaintextSchema,
  })
  .openapi("CreateApiTokenResponse");

export const rotateApiTokenResponseSchema = z
  .object({
    token: apiTokenWithPlaintextSchema,
  })
  .openapi("RotateApiTokenResponse");

export const revokeApiTokenResponseSchema = z
  .object({
    ok: z.literal(true),
    alreadyRevoked: z.literal(true).optional().openapi({
      description: "Present when the token was already revoked and nothing changed.",
    }),
  })
  .openapi("RevokeApiTokenResponse");
