import { and, isNull, lte } from "drizzle-orm";

import type { Database } from "../../db";
import { apiToken } from "../../db/schema/api-token";

export async function processScheduledTokenRevocations(db: Database): Promise<number> {
  const now = new Date();
  const revoked = await db
    .update(apiToken)
    .set({ revokedAt: now })
    .where(and(lte(apiToken.revokeAt, now), isNull(apiToken.revokedAt)))
    .returning({ id: apiToken.id });
  return revoked.length;
}
