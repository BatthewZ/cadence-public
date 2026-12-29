/// <reference types="@cloudflare/workers-types" />

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDb } from "../../db";
import { createTestD1, seedUser, seedWebhook, seedWorkspace, TEST_USER } from "../test-utils";
import { cleanupWebhookDeliveries } from "./webhook-cleanup";

let d1: D1Database;
let dispose: () => Promise<void>;
let busyWebhookId: string;
let quietWebhookId: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, TEST_USER);
  const workspaceId = await seedWorkspace(d1, TEST_USER.id);
  busyWebhookId = (await seedWebhook(d1, workspaceId)).id;
  quietWebhookId = (await seedWebhook(d1, workspaceId)).id;
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await d1.prepare("DELETE FROM webhook_delivery").run();
});

const nowSeconds = () => Math.floor(Date.now() / 1000);
const daysAgoSeconds = (days: number) => nowSeconds() - days * 24 * 60 * 60;

async function seedDeliveries(
  webhookId: string,
  count: number,
  createdAt: (index: number) => number
): Promise<string[]> {
  const ids = Array.from({ length: count }, (_, i) => `${webhookId}-${String(i).padStart(4, "0")}`);
  const insert = d1.prepare(
    `INSERT INTO webhook_delivery (id, webhookId, event, payload, success, attempts, maxAttempts, createdAt, lastAttemptAt)
     VALUES (?1, ?2, 'task.created', '{}', 1, 1, 5, ?3, ?3)`
  );
  await d1.batch(ids.map((id, i) => insert.bind(id, webhookId, createdAt(i))));
  return ids;
}

async function remainingIds(webhookId: string): Promise<string[]> {
  const { results } = await d1
    .prepare("SELECT id FROM webhook_delivery WHERE webhookId = ? ORDER BY id")
    .bind(webhookId)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

describe("cleanupWebhookDeliveries", () => {
  it("deletes 250 deliveries past the 30-day retention and keeps younger ones", async () => {
    await seedDeliveries(busyWebhookId, 250, () => daysAgoSeconds(31));
    const young = await seedDeliveries(quietWebhookId, 3, () => daysAgoSeconds(29));

    expect(await cleanupWebhookDeliveries(createDb(d1))).toBe(250);
    expect(await remainingIds(busyWebhookId)).toEqual([]);
    expect(await remainingIds(quietWebhookId)).toEqual(young);
  });

  it("trims a webhook with 300 deliveries to its newest 200 and leaves others alone", async () => {
    const start = nowSeconds() - 1000;
    const busy = await seedDeliveries(busyWebhookId, 300, (i) => start + i);
    const quiet = await seedDeliveries(quietWebhookId, 200, (i) => start + i);

    expect(await cleanupWebhookDeliveries(createDb(d1))).toBe(100);
    expect(await remainingIds(busyWebhookId)).toEqual(busy.slice(100));
    expect(await remainingIds(quietWebhookId)).toEqual(quiet);
  });

  it("holds the cap when every delivery shares one timestamp", async () => {
    const at = nowSeconds();
    const ids = await seedDeliveries(busyWebhookId, 450, () => at);

    expect(await cleanupWebhookDeliveries(createDb(d1))).toBe(250);
    expect(await remainingIds(busyWebhookId)).toEqual(ids.slice(250));
  });

  it("two overlapping runs still leave exactly the newest 200", async () => {
    const start = nowSeconds() - 1000;
    const ids = await seedDeliveries(busyWebhookId, 450, (i) => start + i);

    const deleted = await Promise.all([
      cleanupWebhookDeliveries(createDb(d1)),
      cleanupWebhookDeliveries(createDb(d1)),
    ]);

    expect(deleted[0] + deleted[1]).toBe(250);
    expect(await remainingIds(busyWebhookId)).toEqual(ids.slice(250));
  });

  it("never trims a delivery still owed a retry, however many newer ones finish", async () => {
    const start = nowSeconds() - 1000;
    const ids = await seedDeliveries(busyWebhookId, 251, (i) => start + i);
    const [owedRetry, ...finished] = ids;
    await d1
      .prepare(
        "UPDATE webhook_delivery SET success = 0, statusCode = 503, nextRetryAt = ? WHERE id = ?"
      )
      .bind(nowSeconds() + 7200, owedRetry)
      .run();

    expect(await cleanupWebhookDeliveries(createDb(d1))).toBe(50);
    expect(await remainingIds(busyWebhookId)).toEqual([owedRetry, ...finished.slice(50)]);
  });
});
