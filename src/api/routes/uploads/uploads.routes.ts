import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import { ALLOWED_ATTACHMENT_TYPES } from "../../../shared/schemas/attachment";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import { uploadAvatarResponseSchema } from "../../../shared/schemas/responses/uploads";
import { ALLOWED_IMAGE_TYPES, MAX_AVATAR_SIZE } from "../../../shared/schemas/upload";
import type { AppEnv } from "../../env";
import {
  requireReadScopeForResource,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  idParam,
  jsonResponse,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
} from "../openapi-helpers";
import { fileUploadBody } from "./file-upload-body";
import { deleteUpload, serveUpload, uploadAvatar } from "./uploads.handlers";

const storageNotConfigured = refusal("File storage is not configured on this server");

const fileBytes = { schema: { type: "string" as const, format: "binary" } };

const servedTypes = Object.fromEntries(
  [...ALLOWED_ATTACHMENT_TYPES, "application/octet-stream"].map((type) => [type, fileBytes])
);

const uploadAvatarRoute = createRoute({
  method: "put",
  path: "/users/me/avatar",
  tags: ["Uploads"],
  summary: "Upload your avatar",
  description: `Stores an image and makes it the caller's avatar. The previous avatar is deleted once the new one is saved; if saving fails, the previous one stays.

**Who:** any signed-in person, for themselves. **Token scope:** \`attachment:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    rateLimit({ max: 10, windowSeconds: 60, prefix: "avatar-upload", keyFn: defaultRateLimitKey }),
  ],
  request: { body: fileUploadBody({ types: ALLOWED_IMAGE_TYPES, maxBytes: MAX_AVATAR_SIZE }) },
  responses: {
    200: jsonResponse(uploadAvatarResponseSchema, "Avatar replaced"),
    400: refusal(
      "No `file`, a type that isn't accepted, a file that is too large, or content that doesn't match its declared type"
    ),
    401: unauthorized,
    403: refusal("The token lacks the scope"),
    429: rateLimited,
    500: refusal("The file couldn't be saved. The previous avatar is unchanged."),
    503: storageNotConfigured,
  },
});

const serveUploadRoute = createRoute({
  method: "get",
  path: "/uploads/{purpose}/{userId}/{filename}",
  tags: ["Uploads"],
  summary: "Download a file",
  description: `Returns the bytes of a stored file. Take the path from the \`url\` of an upload or attachment, or put a \`coverImageKey\` after \`/api/uploads/\`.

The \`Content-Type\` is the type the file was stored with. A task attachment that isn't an image also has \`Content-Disposition: attachment\` with its original name.

A file never changes at its URL, so replies may be cached for a year: \`Cache-Control: public, max-age=31536000, immutable\` for avatars, and \`private\` instead of \`public\` for everything else.

**Who:** any signed-in person for an avatar. For an attachment or a cover, anyone who can see the project it belongs to, with a token that isn't limited to other projects. **Token scope:** \`attachment:read\`, for avatars too. **Rate limit:** 100 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    rateLimit({ max: 100, windowSeconds: 60, prefix: "file-serve", keyFn: defaultRateLimitKey }),
  ],
  request: {
    params: z.object({
      purpose: z.string().openapi({
        param: { name: "purpose", in: "path" },
        description: "`avatar`, `task-attachment`, `task-cover` or `project-cover`",
        example: "task-attachment",
      }),
      userId: z.string().openapi({
        param: { name: "userId", in: "path" },
        description: "ID of the user who uploaded the file",
      }),
      filename: z.string().openapi({
        param: { name: "filename", in: "path" },
        description: "Stored name of the file, not the name it was uploaded with",
        example: "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f.pdf",
      }),
    }),
  },
  responses: {
    200: { description: "The file", content: servedTypes },
    401: unauthorized,
    403: refusal("The token lacks the scope"),
    404: refusal(
      "No such file, or one the caller or the token may not see. The reply doesn't say which."
    ),
    429: rateLimited,
    503: storageNotConfigured,
  },
});

const deleteUploadRoute = createRoute({
  method: "delete",
  path: "/uploads/{id}",
  tags: ["Uploads"],
  summary: "Delete a file",
  description: `Deletes an upload and its stored file.

**Who:** only the person who uploaded it. A token also needs access to the project the file belongs to. **Token scope:** \`attachment:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: { params: pathParams().extend(idParam("Upload ID")) },
  responses: {
    200: jsonResponse(okResponseSchema, "Upload deleted"),
    401: unauthorized,
    403: refusal(
      "Someone else uploaded the file, or the token lacks the scope or access to the file's project"
    ),
    404: refusal("Upload not found"),
    503: storageNotConfigured,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const attachmentReadScope = requireReadScopeForResource("attachment");
const attachmentWriteScope = requireWriteScopeForResource({ resource: "attachment" });

app.use("/users/me/avatar", attachmentReadScope, attachmentWriteScope);
app.use("/uploads/:purpose/:userId/:filename", attachmentReadScope, attachmentWriteScope);
app.use("/uploads/:id", attachmentReadScope, attachmentWriteScope);

registerRoute(app, uploadAvatarRoute, uploadAvatar);
registerRoute(app, serveUploadRoute, serveUpload);
registerRoute(app, deleteUploadRoute, deleteUpload);

export default app;
