import { and, eq, gt, like, lt } from "drizzle-orm";

import type { Database } from "../../db";
import * as schema from "../../db/schema";

const COOLDOWN_SECONDS = 300;
const BUFFER_SECONDS = 5;

export async function isResetCooldownActive(
  db: Database,
  userId: string,
  cooldownSeconds = COOLDOWN_SECONDS,
  bufferSeconds = BUFFER_SECONDS
): Promise<boolean> {
  const cooldownStart = new Date(Date.now() - cooldownSeconds * 1000);
  const recentBuffer = new Date(Date.now() - bufferSeconds * 1000);

  const recentTokens = await db
    .select({ id: schema.verification.id })
    .from(schema.verification)
    .where(
      and(
        eq(schema.verification.value, userId),
        like(schema.verification.identifier, "reset-password:%"),
        gt(schema.verification.createdAt, cooldownStart),
        lt(schema.verification.createdAt, recentBuffer)
      )
    )
    .limit(1);

  return recentTokens.length > 0;
}
