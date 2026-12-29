/// <reference types="@cloudflare/workers-types" />

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppBindings } from "../env";
import * as telemetry from "../lib/telemetry";
import type { TelemetryEvent } from "../lib/telemetry/types";
import {
  createTestD1,
  seedInvitation,
  seedNotification,
  seedProject,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWebhookDelivery,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";
import { handleScheduled } from "./index";

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
const daysAgoSeconds = (days: number) => Math.floor(daysAgo(days).getTime() / 1000);

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let taskId: string;
let quietTaskId: string;
let webhookId: string;
let quietWebhookId: string;
let events: TelemetryEvent[];

const SWEPT_TABLES = [
  "webhook_delivery",
  "session",
  "verification",
  "notification",
  "task_activity",
  "invitation",
  "api_token",
  "idempotency_key",
];

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, TEST_USER);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  const projectId = await seedProject(d1, workspaceId);
  const taskGroupId = await seedTaskGroup(d1, projectId);
  taskId = await seedTask(d1, projectId, taskGroupId);
  quietTaskId = await seedTask(d1, projectId, taskGroupId);
  webhookId = (await seedWebhook(d1, workspaceId)).id;
  quietWebhookId = (await seedWebhook(d1, workspaceId)).id;
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await d1.batch(SWEPT_TABLES.map((table) => d1.prepare(`DELETE FROM ${table}`)));
  await seedOneDueRowPerPolicy();
  events = [];
  vi.spyOn(telemetry, "createTelemetrySink").mockReturnValue({
    track: (event) => events.push(event),
    flush: () => Promise.resolve(),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await d1.prepare("DROP TRIGGER IF EXISTS broken").run();
});

async function seedOneDueRowPerPolicy(): Promise<void> {
  await seedWebhookDelivery(d1, webhookId, { createdAt: daysAgo(40) });
  await seedNotification(d1, TEST_USER.id, { read: true, createdAt: daysAgo(40) });
  await seedNotification(d1, TEST_USER.id, { read: false, createdAt: daysAgo(100) });
  await seedTaskActivity(d1, taskId, TEST_USER.id, { createdAt: daysAgo(100) });
  await seedInvitation(d1, workspaceId, { status: "accepted", expiresAt: daysAgo(10) });
  await seedInvitation(d1, workspaceId, { status: "pending", expiresAt: daysAgo(10) });
  await d1.batch([
    d1
      .prepare(
        "INSERT INTO session (id, userId, token, expiresAt, createdAt, updatedAt) VALUES ('s', ?, 't', ?, 0, 0)"
      )
      .bind(TEST_USER.id, daysAgoSeconds(1)),
    d1
      .prepare(
        "INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('v', 'i', 'x', ?, 0, 0)"
      )
      .bind(daysAgoSeconds(1)),
    d1
      .prepare(
        "INSERT INTO api_token (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, revokeAt, createdAt) VALUES ('tok', ?, ?, 'n', 'h', 'cdn_pat_xxxx', '[]', 'all', ?, 0)"
      )
      .bind(TEST_USER.id, workspaceId, daysAgoSeconds(1)),
    d1
      .prepare(
        "INSERT INTO idempotency_key (userId, key, method, path, fingerprint, status, responseBody, createdAt) VALUES (?, 'k', 'POST', '/api/x', 'f', 201, '{}', ?)"
      )
      .bind(TEST_USER.id, daysAgoSeconds(40)),
  ]);
}

async function rejectWrites(
  table: string,
  operation: "DELETE" | "UPDATE",
  rows = "1"
): Promise<void> {
  await d1
    .prepare(
      `CREATE TRIGGER broken BEFORE ${operation} ON ${table} WHEN ${rows}
       BEGIN SELECT RAISE(ABORT, '${table} is broken'); END`
    )
    .run();
}

async function runScheduled(): Promise<void> {
  const env: AppBindings = {
    DB: d1,
    BETTER_AUTH_SECRET: "test-secret",
    BETTER_AUTH_URL: "http://localhost",
    TOKEN_HASH_PEPPER: "test-pepper",
    ASSETS: {} as Fetcher,
  };
  await handleScheduled({ scheduledTime: Date.now(), cron: "*/5 * * * *" } as ScheduledEvent, env);
}

function failedJobs(): string[] {
  return events.flatMap((e) => (e.type === "cron_task" && !e.success ? [e.taskName] : []));
}

async function count(table: string, where = "1"): Promise<number | undefined> {
  const row = await d1
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
    .first<{ n: number }>();
  return row?.n;
}

const dueRowsLeft = async (): Promise<string[]> => {
  const left: string[] = [];
  for (const table of SWEPT_TABLES) {
    const due = table === "api_token" ? "revokedAt IS NULL" : "1";
    if ((await count(table, due)) !== 0) left.push(table);
  }
  return left;
};

describe("handleScheduled", () => {
  it("clears every due row and reports eight successful jobs", async () => {
    await runScheduled();

    expect(await dueRowsLeft()).toEqual([]);
    expect(failedJobs()).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "cron_run", tasksRun: 8, errors: 0 });
  });

  it.each([
    ["webhook_delivery", "DELETE", "Cleaned up old webhook deliveries"],
    ["session", "DELETE", "Cleaned up expired auth records"],
    ["verification", "DELETE", "Cleaned up expired auth records"],
    ["notification", "DELETE", "Cleaned up old notifications"],
    ["task_activity", "DELETE", "Cleaned up old task activity records"],
    ["invitation", "DELETE", "Cleaned up expired invitations"],
    ["api_token", "UPDATE", "api-token-revocation"],
    ["idempotency_key", "DELETE", "Cleaned up expired idempotency keys"],
  ] as const)(
    "when %s rejects a %s, only '%s' is reported failed and every other table is still swept",
    async (table, operation, job) => {
      await rejectWrites(table, operation);
      await runScheduled();

      expect(failedJobs()).toEqual([job]);
      expect(await dueRowsLeft()).toEqual([table]);
      expect(events.at(-1)).toMatchObject({ type: "cron_run", tasksRun: 8, errors: 1 });
    }
  );

  it.each([
    ["notification", "OLD.read = 1", "read = 0", "Cleaned up old notifications"],
    [
      "invitation",
      "OLD.status = 'accepted'",
      "status = 'pending'",
      "Cleaned up expired invitations",
    ],
  ])(
    "when the first %s policy fails, the second still runs and the job is reported failed",
    async (table, brokenRows, secondPolicyRows, job) => {
      await rejectWrites(table, "DELETE", brokenRows);
      await runScheduled();

      expect(await count(table)).toBe(1);
      expect(await count(table, secondPolicyRows)).toBe(0);
      expect(failedJobs()).toEqual([job]);
    }
  );

  it.each([
    {
      table: "webhook_delivery",
      cap: 200,
      job: "Cleaned up old webhook deliveries",
      insertSql: `INSERT INTO webhook_delivery (id, webhookId, event, payload, success, attempts, maxAttempts, createdAt, lastAttemptAt)
                  VALUES (?1, ?2, 'task.created', '{}', 1, 1, 5, ?3, ?3)`,
      owners: () => ({ busy: webhookId, stale: quietWebhookId }),
    },
    {
      table: "task_activity",
      cap: 500,
      job: "Cleaned up old task activity records",
      insertSql:
        "INSERT INTO task_activity (id, taskId, action, createdAt) VALUES (?, ?, 'updated', ?)",
      owners: () => ({ busy: taskId, stale: quietTaskId }),
    },
  ])(
    "when the $table age policy fails, the cap of $cap still holds and the job is reported failed",
    async ({ table, cap, job, insertSql, owners }) => {
      const { busy, stale } = owners();
      const now = daysAgoSeconds(0);
      const insert = d1.prepare(insertSql);
      await d1.batch([
        d1.prepare(`DELETE FROM ${table}`),
        insert.bind("stale", stale, daysAgoSeconds(200)),
        ...Array.from({ length: cap + 150 }, (_, i) => insert.bind(`young-${i}`, busy, now - i)),
      ]);

      await rejectWrites(table, "DELETE", "OLD.id = 'stale'");
      await runScheduled();

      expect(await count(table, "id LIKE 'young-%'")).toBe(cap);
      expect(await count(table, "id = 'stale'")).toBe(1);
      expect(failedJobs()).toEqual([job]);
    }
  );
});
