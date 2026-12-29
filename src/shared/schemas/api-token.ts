import { z } from "@hono/zod-openapi";

export const createApiTokenSchema = z
  .object({
    name: z.string().min(1).max(100).openapi({
      description: "Human-readable label shown in the UI and audit emails.",
      example: "GitHub Actions deploy",
    }),
    scopes: z
      .array(z.string().min(1))
      .min(1)
      .openapi({
        description: "List of scope strings (e.g. `task:read`, `task:write`, `read:*`).",
        example: ["task:read", "task:write"],
      }),
    projectScope: z.enum(["all", "selected"]).openapi({
      description:
        "`all` grants access to every project in the workspace. `selected` restricts to the project IDs in `projectIds`.",
    }),
    projectIds: z.array(z.string().min(1)).max(50).optional().openapi({
      description: "Required when `projectScope` is `selected`. Max 50 entries.",
    }),
    expiresInDays: z.number().int().min(1).max(3650).optional().openapi({
      description: "Token lifetime in days. Defaults to 365.",
      example: 365,
    }),
  })
  .openapi("CreateApiTokenRequest");
