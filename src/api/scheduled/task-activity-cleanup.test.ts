/// <reference types="@cloudflare/workers-types" />

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDb, type Database } from "../../db";
import {
  createTestD1,
  seedProject,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";
import { cleanupTaskActivity } from "./task-activity-cleanup";

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;
let taskId: string;
let taskId2: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  const workspaceId = await seedWorkspace(d1, TEST_USER.id);
  const projectId = await seedProject(d1, workspaceId);
  const taskGroupId = await seedTaskGroup(d1, projectId);
  taskId = await seedTask(d1, projectId, taskGroupId);
  taskId2 = await seedTask(d1, projectId, taskGroupId);
});

beforeEach(() => {
  db = createDb(d1);
});

afterAll(async () => {
  await dispose();
});

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

async function countActivities(): Promise<number> {
  const result = await d1
    .prepare("SELECT count(*) as cnt FROM task_activity")
    .first<{ cnt: number }>();
  return result?.cnt ?? 0;
}

describe("cleanupTaskActivity", () => {
  beforeEach(async () => {
    await d1.prepare("DELETE FROM task_activity").run();
  });

  it("deletes activity records older than 90 days", async () => {
    await seedTaskActivity(d1, taskId, TEST_USER.id, {
      createdAt: daysAgo(91),
    });

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(1);
    expect(await countActivities()).toBe(0);
  });

  it("preserves activity records within 90 days", async () => {
    await seedTaskActivity(d1, taskId, TEST_USER.id, {
      createdAt: daysAgo(89),
    });

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(0);
    expect(await countActivities()).toBe(1);
  });

  it("enforces per-task cap of 500 records", { timeout: 30_000 }, async () => {
    const base = Date.now();
    const promises: Promise<string>[] = [];
    for (let i = 0; i < 510; i++) {
      promises.push(
        seedTaskActivity(d1, taskId, TEST_USER.id, {
          createdAt: new Date(base - i * 1000),
        })
      );
    }
    await Promise.all(promises);

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(10);
    expect(await countActivities()).toBe(500);
  });

  it("only trims overflowing tasks, leaves others alone", { timeout: 30_000 }, async () => {
    const base = Date.now();
    const promises: Promise<string>[] = [];
    for (let i = 0; i < 510; i++) {
      promises.push(
        seedTaskActivity(d1, taskId, TEST_USER.id, {
          createdAt: new Date(base - i * 1000),
        })
      );
    }
    for (let i = 0; i < 10; i++) {
      promises.push(
        seedTaskActivity(d1, taskId2, TEST_USER.id, {
          createdAt: new Date(base - i * 1000),
        })
      );
    }
    await Promise.all(promises);

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(10);
    expect(await countActivities()).toBe(510);
  });

  it("holds the cap when every record shares one timestamp", async () => {
    const createdAt = Math.floor(daysAgo(1).getTime() / 1000);
    const insert = d1.prepare(
      "INSERT INTO task_activity (id, taskId, action, createdAt) VALUES (?, ?, 'updated', ?)"
    );
    await d1.batch(
      Array.from({ length: 650 }, (_, i) => insert.bind(`tied-${i}`, taskId, createdAt))
    );

    expect(await cleanupTaskActivity(db)).toBe(150);
    expect(await countActivities()).toBe(500);
  });

  it("handles empty table", async () => {
    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(0);
  });

  it("handles batching with more than 100 old records", { timeout: 15_000 }, async () => {
    const promises: Promise<string>[] = [];
    for (let i = 0; i < 150; i++) {
      promises.push(
        seedTaskActivity(d1, taskId, TEST_USER.id, {
          createdAt: daysAgo(91),
        })
      );
    }
    await Promise.all(promises);

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(150);
    expect(await countActivities()).toBe(0);
  });

  it("time-based cleanup reduces count below cap threshold", { timeout: 30_000 }, async () => {
    const base = Date.now();
    const promises: Promise<string>[] = [];
    for (let i = 0; i < 200; i++) {
      promises.push(
        seedTaskActivity(d1, taskId, TEST_USER.id, {
          createdAt: daysAgo(91),
        })
      );
    }
    for (let i = 0; i < 400; i++) {
      promises.push(
        seedTaskActivity(d1, taskId, TEST_USER.id, {
          createdAt: new Date(base - i * 1000),
        })
      );
    }
    await Promise.all(promises);

    const deleted = await cleanupTaskActivity(db);

    expect(deleted).toBe(200);
    expect(await countActivities()).toBe(400);
  });
});
