import { getTableColumns, getTableName } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import type { Database } from "../../db";

export const D1_MAX_BOUND_PARAMS = 100;
const MAX_STATEMENTS_PER_BATCH = 500;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

export function chunkIds<T>(ids: readonly T[], otherParams = 0): T[][] {
  const idsPerStatement = D1_MAX_BOUND_PARAMS - otherParams;
  if (idsPerStatement < 1) {
    throw new Error(
      `chunkIds: ${otherParams} other bound parameters leave no room for ids (D1 allows ${D1_MAX_BOUND_PARAMS} per statement)`
    );
  }
  return chunk(ids, idsPerStatement);
}

export function insertStatements<T extends SQLiteTable>(
  db: Database,
  table: T,
  rows: readonly T["$inferInsert"][]
): BatchItem<"sqlite">[] {
  const columnCount = Object.keys(getTableColumns(table)).length;
  const rowsPerStatement = Math.floor(D1_MAX_BOUND_PARAMS / columnCount);
  if (rowsPerStatement < 1) {
    throw new Error(
      `insertStatements: ${getTableName(table)} has ${columnCount} columns; D1 allows ${D1_MAX_BOUND_PARAMS} bound parameters per statement`
    );
  }
  return chunk(rows, rowsPerStatement).map((group) => db.insert(table).values(group));
}

export async function runBatches(db: Database, statements: BatchItem<"sqlite">[]): Promise<void> {
  for (const [first, ...rest] of chunk(statements, MAX_STATEMENTS_PER_BATCH)) {
    await db.batch([first, ...rest]);
  }
}
