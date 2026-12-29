import { z } from "@hono/zod-openapi";

export const uploadedFileSchema = z
  .object({
    id: z.string().openapi({ description: "Upload ID, as `DELETE /uploads/{id}` takes it." }),
    url: z.string().openapi({
      description: "Path that serves the file.",
      example: "/api/uploads/avatar/user-id/4f1c2d3e.png",
    }),
    filename: z.string().openapi({ description: "The name the file was sent with." }),
    mimeType: z.string(),
    size: z.number().int().nonnegative().openapi({ description: "Size in bytes." }),
  })
  .openapi("UploadedFile");

export const uploadAvatarResponseSchema = z
  .object({ upload: uploadedFileSchema })
  .openapi("UploadAvatarResponse");
