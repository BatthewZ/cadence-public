/// <reference types="@cloudflare/workers-types" />
import { and, eq, getTableColumns, getTableName, inArray, is } from "drizzle-orm";
import { integer, SQLiteTable, sqliteTable } from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { createDb, type Database } from "../../db";
import type { CompleteRow } from "../../db/complete-row";
import * as schema from "../../db/schema";
import { project, task } from "../../db/schema";
import { generateNKeysBetween } from "../../shared/lib/fractional-index";
import {
  createTestD1,
  seedProject,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";
import { chunkIds, D1_MAX_BOUND_PARAMS, insertStatements, runBatches } from "./d1-limits";

let d1: D1Database;
let db: Database;
let dispose: () => Promise<void>;
let projectId: string;
let taskGroupId: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  db = createDb(d1);
  await seedUser(d1, TEST_USER);
  const workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);
  taskGroupId = await seedTaskGroup(d1, projectId);
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await db.delete(task);
});

function completeTaskRows(count: number): CompleteRow<typeof task>[] {
  const now = new Date("2026-03-01T09:30:00.000Z");
  return generateNKeysBetween(null, null, count).map((position, index) => ({
    id: crypto.randomUUID(),
    projectId,
    taskGroupId,
    title: `Task ${index}`,
    description: "Every column is bound",
    assigneeId: TEST_USER.id,
    priority: "high",
    completed: true,
    completedAt: now,
    completedBy: TEST_USER.id,
    startDate: new Date("2026-03-01T00:00:00.000Z"),
    dueDate: new Date("2026-03-02T00:00:00.000Z"),
    cost: 1250,
    icon: "rocket",
    coverImageKey: "covers/key.png",
    coverImagePosition: 40,
    coverUnsplash: null,
    recurrenceRule: JSON.stringify({ frequency: "daily", interval: 1 }),
    recurrenceParentId: null,
    recurrenceSeriesId: crypto.randomUUID(),
    sourceUid: `event-${index}@example.com`,
    position,
    createdAt: now,
    updatedAt: now,
  }));
}

function boundParams(statement: unknown): number {
  return (statement as { toSQL(): { params: unknown[] } }).toSQL().params.length;
}

function tableWithColumns(width: number) {
  const names = Array.from({ length: width }, (_, index) => `c${index}`);
  return {
    table: sqliteTable(
      `width_${width}`,
      Object.fromEntries(names.map((name) => [name, integer(name)]))
    ),
    row: Object.fromEntries(names.map((name, index) => [name, index])),
  };
}

describe("insertStatements", () => {
  it("inserts 500 complete rows of the widest table on a real D1", async () => {
    const tables = Object.values(schema).filter((value) => is(value, SQLiteTable));
    const widest = tables.reduce((a, b) =>
      Object.keys(getTableColumns(b)).length > Object.keys(getTableColumns(a)).length ? b : a
    );
    expect(getTableName(widest)).toBe(getTableName(task));

    const rows = completeTaskRows(500);
    await runBatches(db, insertStatements(db, task, rows));

    const stored = await db.select().from(task).orderBy(task.position);
    expect(stored).toEqual(rows);
  });

  it("is atomic when its statements share one db.batch", async () => {
    const rows = completeTaskRows(120);
    rows[119] = { ...rows[119], id: rows[0].id };
    const [first, ...rest] = insertStatements(db, task, rows);

    await expect(db.batch([first, ...rest])).rejects.toThrow();
    expect(await db.$count(task)).toBe(0);
  });

  it("keeps every row, in order, at or under the limit for any table width", () => {
    for (let width = 1; width <= D1_MAX_BOUND_PARAMS; width += 1) {
      const { table, row } = tableWithColumns(width);
      const counts = insertStatements(
        db,
        table,
        Array.from({ length: 130 }, () => row)
      ).map(boundParams);

      expect(Math.max(...counts), `${width} columns`).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
      expect(
        counts.reduce((sum, count) => sum + count, 0),
        `${width} columns`
      ).toBe(130 * width);
    }
  });

  it("counts columns that only some rows supply", () => {
    const { table, row } = tableWithColumns(20);
    const rows = [{ c0: 1 }, ...Array.from({ length: 30 }, () => row)];

    for (const statement of insertStatements(db, table, rows)) {
      expect(boundParams(statement)).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
    }
  });

  it("refuses a table one row of which could exceed the limit", () => {
    const { table, row } = tableWithColumns(D1_MAX_BOUND_PARAMS + 1);
    expect(() => insertStatements(db, table, [row])).toThrow("width_101");
  });

  it("returns no statements for no rows", () => {
    expect(insertStatements(db, task, [])).toEqual([]);
  });
});

describe("chunkIds", () => {
  const ids = Array.from({ length: 250 }, (_, index) => `id-${index}`);

  it("fills each chunk up to the limit", () => {
    const chunks = chunkIds(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(ids);
  });

  it("leaves room for the statement's other parameters", () => {
    expect(chunkIds(ids, 3).map((chunk) => chunk.length)).toEqual([97, 97, 56]);
  });

  it("produces statements D1 accepts at exactly the limit", async () => {
    await runBatches(db, insertStatements(db, task, completeTaskRows(150)));
    const stored = await db.select({ id: task.id }).from(task);

    const chunks = chunkIds(
      stored.map((row) => row.id),
      1
    );
    expect(chunks[0]).toHaveLength(99);
    const found = await Promise.all(
      chunks.map((chunk) =>
        db
          .select({ id: task.id })
          .from(task)
          .where(and(eq(task.projectId, projectId), inArray(task.id, chunk)))
      )
    );
    expect(found.flat()).toHaveLength(150);
  });

  it("returns no chunks for no ids", () => {
    expect(chunkIds([])).toEqual([]);
  });

  it("refuses when the other parameters leave no room for an id", () => {
    expect(() => chunkIds(ids, D1_MAX_BOUND_PARAMS)).toThrow("100 other bound parameters");
  });
});

describe("runBatches", () => {
  it("does nothing for no statements", async () => {
    const batch = vi.spyOn(db, "batch");
    await runBatches(db, []);
    expect(batch).not.toHaveBeenCalled();
    batch.mockRestore();
  });

  it("runs more statements than one batch holds, in order, one batch at a time", async () => {
    const statements = Array.from({ length: 750 }, (_, index) =>
      db.update(project).set({ budget: index }).where(eq(project.id, projectId))
    );
    const started: unknown[][] = [];
    let running = 0;
    const batch = vi.spyOn(db, "batch").mockImplementation(async (group) => {
      expect(++running).toBe(1);
      started.push([...group]);
      await Promise.resolve();
      running--;
      return [] as never;
    });

    await runBatches(db, statements);
    batch.mockRestore();

    expect(started.map((group) => group.length)).toEqual([500, 250]);
    started.flat().forEach((statement, index) => expect(statement).toBe(statements[index]));
  });
});

describe("CompleteRow", () => {
  it("rejects a row missing a nullable or defaulted column", () => {
    type Row = CompleteRow<typeof task>;
    expectTypeOf<Omit<Row, "sourceUid">>().not.toExtend<Row>();
    expectTypeOf<Omit<Row, "completed">>().not.toExtend<Row>();
    expectTypeOf<Omit<Row, "sourceUid"> & { sourceUid: undefined }>().not.toExtend<Row>();
    expectTypeOf<typeof task.$inferSelect>().toExtend<Row>();
  });
});
