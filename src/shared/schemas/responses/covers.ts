import { z } from "@hono/zod-openapi";

import { unsplashCoverPayloadSchema } from "../unsplash";
import { uploadedFileSchema } from "./uploads";

export const unsplashPhotoSchema = z
  .object(unsplashCoverPayloadSchema.shape)
  .openapi("UnsplashPhoto");

export const uploadCoverResponseSchema = z
  .object({
    upload: uploadedFileSchema,
    coverImageKey: z.string().openapi({
      description: "The new cover. `upload.url` is this key after `/api/uploads/`.",
      example: "task-cover/user-id/4f1c2d3e.png",
    }),
    coverUnsplash: z.null().openapi({ description: "An uploaded cover replaces an Unsplash one." }),
  })
  .openapi("UploadCoverResponse");

export const applyUnsplashCoverResponseSchema = z
  .object({
    coverImageKey: z.null().openapi({ description: "An Unsplash cover replaces an uploaded one." }),
    coverUnsplash: unsplashPhotoSchema,
  })
  .openapi("ApplyUnsplashCoverResponse");
