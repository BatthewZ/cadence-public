import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import type { ZodType } from "zod";

export function validationHook(
  result: {
    success: boolean;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  },
  c: Context
) {
  if (!result.success) {
    return c.json(
      {
        error: "Validation failed",
        details: result.error!.issues.map((i) => ({
          path: i.path.map(String).join("."),
          message: i.message,
        })),
      },
      400
    );
  }
}

export function validateBody<T extends ZodType>(schema: T) {
  return zValidator("json", schema, validationHook);
}

export function validateQuery<T extends ZodType>(schema: T) {
  return zValidator("query", schema, validationHook);
}
