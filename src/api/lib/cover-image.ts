import { eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../db";
import { upload } from "../../db/schema/uploads";
import type {
  StoredUnsplashCoverPayload,
  UnsplashCoverPayload,
} from "../../shared/schemas/unsplash";
import { unsplashCoverPayloadSchema } from "../../shared/schemas/unsplash";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "../../shared/schemas/upload";
import type { AppEnv } from "../env";
import { deferWork } from "./defer";
import { errorResponse } from "./error-response";
import { logError } from "./log-path";
import { deleteObject, generateObjectKey, putObject } from "./storage";
import { createUnsplashService } from "./unsplash";
import { uploadedFile } from "./uploaded-file";
import { validJson } from "./validated";

interface EntityWithCover {
  id: string;
  coverImageKey: string | null;
  coverUnsplash: StoredUnsplashCoverPayload | null;
}

export interface CoverSourceUpdate {
  coverImageKey: string | null;
  coverUnsplash: UnsplashCoverPayload | null;
}

interface UploadCoverOptions {
  purpose: string;
  getEntity: (db: Database) => Promise<EntityWithCover | null>;
  setEntityCover: (db: Database, cover: CoverSourceUpdate, updatedAt: Date) => Promise<void>;
}

interface DeleteCoverOptions {
  purpose: string;
  getEntity: (db: Database) => Promise<EntityWithCover | null>;
  setEntityCover: (db: Database, cover: CoverSourceUpdate, updatedAt: Date) => Promise<void>;
  entityLabel: string;
}

interface ApplyUnsplashCoverOptions {
  purpose: string;
  getEntity: (db: Database) => Promise<EntityWithCover | null>;
  setEntityCover: (db: Database, cover: CoverSourceUpdate, updatedAt: Date) => Promise<void>;
}

export async function handleUploadCover(c: Context<AppEnv>, opts: UploadCoverOptions) {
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

  if (file.size > MAX_UPLOAD_SIZE) {
    return errorResponse(c, "File too large. Maximum size is 5MB", 400);
  }

  const db = c.get("db");

  const entity = await opts.getEntity(db);
  if (!entity) {
    return errorResponse(c, "Not found", 404);
  }

  const oldCoverKey = entity.coverImageKey;
  let oldUploadRecord: { id: string; key: string } | undefined;

  if (oldCoverKey) {
    const [record] = await db
      .select({ id: upload.id, key: upload.key })
      .from(upload)
      .where(eq(upload.key, oldCoverKey))
      .limit(1);
    oldUploadRecord = record;
  }

  const key = generateObjectKey(opts.purpose, user.id, file.name);
  const arrayBuffer = await file.arrayBuffer();

  try {
    await putObject(storage, key, arrayBuffer, {
      mimeType: file.type,
      filename: file.name,
    });
  } catch (error) {
    logError(`Failed to upload ${opts.purpose} to R2`, { userId: user.id, key }, error, c);
    return errorResponse(c, "Failed to upload file", 500);
  }

  const id = crypto.randomUUID();
  const now = new Date();

  const record = {
    id,
    userId: user.id,
    key,
    filename: file.name,
    mimeType: file.type,
    size: file.size,
    purpose: opts.purpose,
    createdAt: now,
  };

  const coverUrl = `/api/uploads/${key}`;

  try {
    await db.insert(upload).values(record);
    await opts.setEntityCover(db, { coverImageKey: key, coverUnsplash: null }, now);
  } catch (error) {
    await deleteObject(storage, key).catch((cleanupError: unknown) =>
      logError(
        `Failed to clean up orphaned R2 object for ${opts.purpose}`,
        { uploadId: id, key },
        cleanupError,
        c
      )
    );
    await db
      .delete(upload)
      .where(eq(upload.id, id))
      .catch((cleanupError: unknown) =>
        logError(
          `Failed to clean up orphaned upload record for ${opts.purpose}`,
          { uploadId: id },
          cleanupError,
          c
        )
      );
    logError(
      `Failed to save ${opts.purpose} upload record`,
      { userId: user.id, uploadId: id, key },
      error,
      c
    );
    return errorResponse(c, "Failed to save upload", 500);
  }

  if (oldUploadRecord) {
    const { id: uploadId, key } = oldUploadRecord;
    await deleteObject(storage, key).catch((error: unknown) =>
      logError(`Failed to delete old ${opts.purpose} R2 object`, { uploadId, key }, error, c)
    );
    await db
      .delete(upload)
      .where(eq(upload.id, uploadId))
      .catch((error: unknown) =>
        logError(`Failed to delete old ${opts.purpose} upload record`, { uploadId }, error, c)
      );
  }

  return c.json({
    upload: {
      id: record.id,
      url: coverUrl,
      filename: record.filename,
      mimeType: record.mimeType,
      size: record.size,
    },
    coverImageKey: key,
    coverUnsplash: null,
  });
}

export async function handleApplyUnsplashCover(
  c: Context<AppEnv>,
  opts: ApplyUnsplashCoverOptions
) {
  const storage = c.env.STORAGE;

  const svc = createUnsplashService(c.env);
  if (!svc) return errorResponse(c, "Unsplash is not configured", 503);

  const payload = validJson(c, unsplashCoverPayloadSchema);

  const db = c.get("db");

  const entity = await opts.getEntity(db);
  if (!entity) {
    return errorResponse(c, "Not found", 404);
  }

  const oldCoverKey = entity.coverImageKey;
  if (oldCoverKey && !storage) {
    return errorResponse(c, "File storage is not configured", 503);
  }

  let oldUploadRecord: { id: string; key: string } | undefined;
  if (oldCoverKey) {
    const [record] = await db
      .select({ id: upload.id, key: upload.key })
      .from(upload)
      .where(eq(upload.key, oldCoverKey))
      .limit(1);
    oldUploadRecord = record;
  }

  const now = new Date();
  try {
    await opts.setEntityCover(db, { coverImageKey: null, coverUnsplash: payload }, now);
  } catch (error) {
    logError(`Failed to apply Unsplash cover for ${opts.purpose}`, {}, error, c);
    return errorResponse(c, "Failed to apply cover", 500);
  }

  if (oldUploadRecord && storage) {
    const { id: uploadId, key } = oldUploadRecord;
    await deleteObject(storage, key).catch((error: unknown) =>
      logError(`Failed to delete old ${opts.purpose} R2 object`, { uploadId, key }, error, c)
    );
    await db
      .delete(upload)
      .where(eq(upload.id, uploadId))
      .catch((error: unknown) =>
        logError(`Failed to delete old ${opts.purpose} upload record`, { uploadId }, error, c)
      );
  }

  deferWork(c, () => svc.trackDownload(payload.downloadLocation));

  return c.json({
    coverImageKey: null,
    coverUnsplash: payload,
  });
}

export async function handleDeleteCover(c: Context<AppEnv>, opts: DeleteCoverOptions) {
  const db = c.get("db");

  const entity = await opts.getEntity(db);
  if (!entity) {
    return errorResponse(c, "Not found", 404);
  }

  if (!entity.coverImageKey && !entity.coverUnsplash) {
    return c.json({ ok: true });
  }

  const coverKey = entity.coverImageKey;
  const storage = c.env.STORAGE;

  if (coverKey && !storage) {
    return errorResponse(c, "File storage is not configured", 503);
  }

  const now = new Date();
  await opts.setEntityCover(db, { coverImageKey: null, coverUnsplash: null }, now);

  if (coverKey && storage) {
    await deleteObject(storage, coverKey).catch((error: unknown) => {
      logError(`Failed to delete ${opts.entityLabel} cover from R2`, { key: coverKey }, error, c);
    });

    const [uploadRecord] = await db
      .select({ id: upload.id })
      .from(upload)
      .where(eq(upload.key, coverKey))
      .limit(1);

    if (uploadRecord) {
      await db.delete(upload).where(eq(upload.id, uploadRecord.id));
    }
  }

  return c.json({ ok: true });
}
