import { and, asc, gt, ne, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import type { Database } from "../../db";
import { generateKeyBetween } from "../../shared/lib/fractional-index";

export function isUniqueConstraintViolation(err: unknown): boolean {
  let current: unknown = err;
  while (current instanceof Error) {
    if (/UNIQUE constraint failed/i.test(current.message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function retryOnPositionConflict<T>(
  fn: () => Promise<T>,
  maxAttempts = 10
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isUniqueConstraintViolation(err)) throw err;
      lastError = err;
    }
  }
  throw new Error(`Position conflict persisted after ${maxAttempts} attempts`, {
    cause: lastError,
  });
}

export async function writeClientPosition<T>(
  requested: string,
  nextAfter: (position: string) => Promise<string | null>,
  write: (position: string) => Promise<T>
): Promise<T> {
  let attempt = 0;
  return retryOnPositionConflict(async () => {
    const position =
      attempt++ === 0 ? requested : generateKeyBetween(requested, await nextAfter(requested));
    return write(position);
  });
}

export function nextSiblingPosition(
  db: Database,
  table: SQLiteTable & { id: AnySQLiteColumn; position: AnySQLiteColumn<{ data: string }> },
  siblings: SQL,
  selfId: string
): (after: string) => Promise<string | null> {
  return async (after) => {
    const [next] = await db
      .select({ position: table.position })
      .from(table)
      .where(and(siblings, gt(table.position, after), ne(table.id, selfId)))
      .orderBy(asc(table.position))
      .limit(1);
    return next?.position ?? null;
  };
}
