import { z } from "@hono/zod-openapi";

import { storedUnsplashCoverPayloadSchema } from "../unsplash";

// Not .nullable() on a schema named with .openapi(): its nullability is written wrongly or lost.
export const orNull = <Named extends z.ZodType>(named: Named) => z.union([named, z.null()]);

export const coverUnsplashResponseSchema = orNull(
  z.object(storedUnsplashCoverPayloadSchema.shape).openapi("StoredUnsplashPhoto")
).openapi({
  description:
    "The Unsplash photo used as the cover. Null when the cover is an uploaded image or there is none.",
});

export const isoTimestamp = z.string().openapi({
  description: "ISO 8601 timestamp",
  example: "2025-01-15T09:30:00.000Z",
});

export const okResponseSchema = z.object({ ok: z.literal(true) }).openapi("OkResponse");
