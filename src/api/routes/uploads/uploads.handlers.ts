import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../../db";
import { user as userTable } from "../../../db/schema/auth";
import { project } from "../../../db/schema/project";
import { task } from "../../../db/schema/task";
import { taskAttachment } from "../../../db/schema/task-attachment";
import { upload } from "../../../db/schema/uploads";
import { ALLOWED_IMAGE_TYPES, MAX_AVATAR_SIZE } from "../../../shared/schemas/upload";
import type { AppEnv } from "../../env";
import type { ProjectResource } from "../../lib/access";
import { canReach, resolveAccess } from "../../lib/access";
import { errorResponse } from "../../lib/error-response";
import { logError } from "../../lib/log-path";
import { detectMimeType } from "../../lib/mime-detect";
import { requireParam, requireParams } from "../../lib/params";
import { deleteObject, generateObjectKey, getObject, putObject } from "../../lib/storage";
import { uploadedFile } from "../../lib/uploaded-file";
import { tokenAllowsProject } from "../../middleware/authorize";

export async function uploadAvatar(c: Context<AppEnv>) {
  const storage = c.env.STORAGE;
  if (!storage) return errorResponse(c, "File storage is not configured", 503);

  const user = c.get("user")!;

  const file = await uploadedFile(c);
  if (!file) {
    return errorResponse(c, "No file provided", 400);
  }

  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return errorResponse(c, "Invalid file type. Allowed: JPEG, PNG, GIF, WebP", 400);
  }

  if (file.size > MAX_AVATAR_SIZE) {
    return errorResponse(c, "File too large. Maximum size is 2MB", 400);
  }

  const db = c.get("db");

  const [oldAvatar] = await db
    .select()
    .from(upload)
    .where(and(eq(upload.userId, user.id), eq(upload.purpose, "avatar")))
    .limit(1);

  const key = generateObjectKey("avatar", user.id, file.name);
  const arrayBuffer = await file.arrayBuffer();

  const detectedMime = detectMimeType(arrayBuffer, file.type);
  if (!detectedMime) {
    return errorResponse(c, "File content does not match its declared type", 400);
  }

  const verifiedMimeType = detectedMime;

  try {
    await putObject(storage, key, arrayBuffer, {
      mimeType: verifiedMimeType,
      filename: file.name,
    });
  } catch (error) {
    logError("Failed to upload file to R2", { userId: user.id, key }, error, c);
    return errorResponse(c, "Failed to upload file", 500);
  }

  const id = crypto.randomUUID();
  const now = new Date();

  const record = {
    id,
    userId: user.id,
    key,
    filename: file.name,
    mimeType: verifiedMimeType,
    size: file.size,
    purpose: "avatar" as const,
    createdAt: now,
  };

  const avatarUrl = `/api/uploads/${key}`;

  try {
    await db.batch([
      db.insert(upload).values(record),
      db
        .update(userTable)
        .set({ image: avatarUrl, updatedAt: now })
        .where(eq(userTable.id, user.id)),
    ] as const);
  } catch (error) {
    await deleteObject(storage, key).catch((err: unknown) =>
      logError("Failed to clean up orphaned avatar R2 object", { userId: user.id, key }, err, c)
    );
    await db
      .delete(upload)
      .where(eq(upload.id, id))
      .catch((err: unknown) =>
        logError(
          "Failed to clean up orphaned avatar upload record",
          { userId: user.id, uploadId: id },
          err,
          c
        )
      );
    logError("Failed to save upload record", { userId: user.id, uploadId: id, key }, error, c);
    return errorResponse(c, "Failed to save upload", 500);
  }

  if (oldAvatar) {
    await deleteObject(storage, oldAvatar.key).catch((err: unknown) =>
      logError(
        "Failed to delete old avatar R2 object",
        { userId: user.id, key: oldAvatar.key },
        err,
        c
      )
    );
    await db
      .delete(upload)
      .where(eq(upload.id, oldAvatar.id))
      .catch((err: unknown) =>
        logError(
          "Failed to delete old avatar upload record",
          { userId: user.id, uploadId: oldAvatar.id },
          err,
          c
        )
      );
  }

  return c.json({
    upload: {
      id: record.id,
      url: avatarUrl,
      filename: record.filename,
      mimeType: record.mimeType,
      size: record.size,
    },
  });
}

const PUBLIC_UPLOAD_PURPOSE = "avatar";

async function callerMayRead(
  c: Context<AppEnv>,
  resource: ProjectResource,
  id: string,
  userId: string
): Promise<boolean> {
  const result = await resolveAccess(c.get("db"), resource, id, userId);
  if (!result.found || !result.access) return false;
  return tokenAllowsProject(c.get("apiToken"), result.access.project);
}

const MAX_COVER_CLAIMS_EXAMINED = 8;

async function resolveCoverOwner<TRow extends { id: string }>(
  claims: TRow[],
  getUploaderId: () => Promise<string | null>,
  uploaderCanReach: (entityId: string, uploaderId: string) => Promise<boolean>
): Promise<TRow | null> {
  if (claims.length === 0) return null;
  if (claims.length === 1) return claims[0];

  const uploaderId = await getUploaderId();
  if (!uploaderId) return null;

  let owner: TRow | null = null;
  for (const claim of claims) {
    if (!(await uploaderCanReach(claim.id, uploaderId))) continue;
    if (owner) return null;
    owner = claim;
  }
  return owner;
}

async function uploaderOfKey(db: Database, key: string, purpose: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: upload.userId })
    .from(upload)
    .where(and(eq(upload.key, key), eq(upload.purpose, purpose)))
    .limit(1);
  return row?.userId ?? null;
}

async function isUploadAuthorized(
  c: Context<AppEnv>,
  db: Database,
  purpose: string,
  key: string,
  userId: string
): Promise<boolean> {
  switch (purpose) {
    case PUBLIC_UPLOAD_PURPOSE:
      return true;

    case "task-attachment": {
      const [row] = await db
        .select({ taskId: taskAttachment.taskId })
        .from(taskAttachment)
        .innerJoin(upload, eq(taskAttachment.uploadId, upload.id))
        .where(eq(upload.key, key))
        .limit(1);
      if (!row) return false;

      return callerMayRead(c, "task", row.taskId, userId);
    }

    case "task-cover": {
      const row = await resolveCoverOwner(
        await db
          .select({ id: task.id })
          .from(task)
          .where(eq(task.coverImageKey, key))
          .limit(MAX_COVER_CLAIMS_EXAMINED),
        () => uploaderOfKey(db, key, purpose),
        (taskId, uploaderId) => canReach(db, "task", taskId, uploaderId)
      );
      if (!row) return false;

      return callerMayRead(c, "task", row.id, userId);
    }

    case "project-cover": {
      const row = await resolveCoverOwner(
        await db
          .select({ id: project.id })
          .from(project)
          .where(eq(project.coverImageKey, key))
          .limit(MAX_COVER_CLAIMS_EXAMINED),
        () => uploaderOfKey(db, key, purpose),
        (projectId, uploaderId) => canReach(db, "project", projectId, uploaderId)
      );
      if (!row) return false;

      return callerMayRead(c, "project", row.id, userId);
    }

    default:
      return false;
  }
}

export async function serveUpload(c: Context<AppEnv>) {
  const storage = c.env.STORAGE;
  if (!storage) return errorResponse(c, "File storage is not configured", 503);

  const user = c.get("user");
  if (!user) return errorResponse(c, "Unauthorized", 401);

  const { purpose, userId, filename } = requireParams(c, "purpose", "userId", "filename");

  if (purpose.includes("/") || userId.includes("/") || filename.includes("/")) {
    return errorResponse(c, "File not found", 404);
  }

  const key = `${purpose}/${userId}/${filename}`;

  const db = c.get("db");
  if (!(await isUploadAuthorized(c, db, purpose, key, user.id))) {
    return errorResponse(c, "File not found", 404);
  }

  const object = await getObject(storage, key);
  if (!object) {
    return errorResponse(c, "File not found", 404);
  }

  const isPublic = purpose === PUBLIC_UPLOAD_PURPOSE;
  c.header("Cache-Control", `${isPublic ? "public" : "private"}, max-age=31536000, immutable`);

  const contentType = object.httpMetadata?.contentType ?? "application/octet-stream";
  c.header("Content-Type", contentType);

  if (purpose === "task-attachment" && !contentType.startsWith("image/")) {
    const originalFilename = object.customMetadata?.filename ?? filename;
    const safeFilename = originalFilename.replace(/[\r\n"\\]/g, "_");
    c.header("Content-Disposition", `attachment; filename="${safeFilename}"`);
  }

  return c.body(await object.arrayBuffer());
}

export async function deleteUpload(c: Context<AppEnv>) {
  const storage = c.env.STORAGE;
  if (!storage) return errorResponse(c, "File storage is not configured", 503);

  const user = c.get("user")!;
  const id = requireParam(c, "id");
  const db = c.get("db");

  const [record] = await db.select().from(upload).where(eq(upload.id, id)).limit(1);
  if (!record) {
    return errorResponse(c, "Upload not found", 404);
  }
  if (record.userId !== user.id) {
    return errorResponse(c, "Forbidden", 403);
  }
  if (
    c.get("apiToken") &&
    !(await isUploadAuthorized(c, db, record.purpose, record.key, user.id))
  ) {
    return errorResponse(c, "Forbidden", 403);
  }

  await db.delete(upload).where(eq(upload.id, id));

  await deleteObject(storage, record.key).catch((err: unknown) => {
    logError(
      "Failed to delete object from storage",
      { userId: user.id, uploadId: id, key: record.key },
      err,
      c
    );
  });

  return c.json({ ok: true });
}
