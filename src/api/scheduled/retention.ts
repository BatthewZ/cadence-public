import { type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import type { Database } from "../../db";

const DELETE_BATCH_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY_MS);
}

async function deleteInBatches(
  db: Database,
  table: SQLiteTable,
  doomed: SQL,
  skip = 0
): Promise<number> {
  let total = 0;
  let deleted: number;
  do {
    const rows = await db
      .delete(table)
      .where(
        sql`rowid IN (SELECT rowid FROM ${table} WHERE ${doomed} LIMIT ${DELETE_BATCH_SIZE} OFFSET ${skip})`
      )
      .returning({ rowid: sql<number>`rowid` });
    deleted = rows.length;
    total += deleted;
  } while (deleted === DELETE_BATCH_SIZE);
  return total;
}

export function deleteWhere(
  db: Database,
  table: SQLiteTable,
  ...conditions: [SQL, ...SQL[]]
): Promise<number> {
  return deleteInBatches(db, table, sql.join(conditions, sql` AND `));
}

interface Cap {
  owner: SQLiteColumn;
  createdAt: SQLiteColumn;
  keep: number;
  deletable?: SQL;
}

export async function deleteBeyondNewest(
  db: Database,
  table: SQLiteTable,
  { owner, createdAt, keep, deletable = sql`1 = 1` }: Cap
): Promise<number> {
  const overCap = await db
    .select({ id: sql<string>`${owner}` })
    .from(table)
    .where(deletable)
    .groupBy(owner)
    .having(sql`count(*) > ${keep}`);

  let total = 0;
  for (const { id } of overCap) {
    const newestFirst = sql`${owner} = ${id} AND ${deletable} ORDER BY ${createdAt} DESC, rowid DESC`;
    total += await deleteInBatches(db, table, newestFirst, keep);
  }
  return total;
}

export async function runPolicies(
  policies: Record<string, () => Promise<number>>
): Promise<number> {
  const failures: { name: string; error: unknown }[] = [];
  let total = 0;
  for (const [name, run] of Object.entries(policies)) {
    try {
      total += await run();
    } catch (error) {
      failures.push({ name, error });
    }
  }
  if (failures.length > 0) {
    const reasons = failures.map(({ name, error }) => `${name}: ${String(error)}`).join("; ");
    throw new AggregateError(
      failures.map(({ error }) => error),
      `${failures.length} of ${Object.keys(policies).length} policies failed (${reasons})`
    );
  }
  return total;
}
