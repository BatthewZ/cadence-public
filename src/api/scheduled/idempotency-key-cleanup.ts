import { lt } from "drizzle-orm";

import type { Database } from "../../db";
import { idempotencyKey } from "../../db/schema/idempotency-key";
import { IDEMPOTENCY_TTL_DAYS } from "../../shared/constants/offline-sync";
import { daysAgo, deleteWhere } from "./retention";

export async function cleanupIdempotencyKeys(db: Database): Promise<number> {
  return deleteWhere(
    db,
    idempotencyKey,
    lt(idempotencyKey.createdAt, daysAgo(IDEMPOTENCY_TTL_DAYS))
  );
}
