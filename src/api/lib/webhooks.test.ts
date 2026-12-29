/// <reference types="@cloudflare/workers-types" />

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb, type Database } from "../../db";
import { webhook, webhookDelivery } from "../../db/schema/webhook";
import {
  createTestD1,
  seedUser,
  seedWebhook,
  seedWebhookDelivery,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";
import {
  deliverWebhook,
  generateWebhookSecret,
  processWebhookRetries,
  signPayload,
  validateWebhookUrl,
} from "./webhooks";

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedWorkspace(d1, TEST_USER.id);
});

afterAll(async () => {
  await dispose();
});

beforeEach(() => {
  db = createDb(d1);
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("generateWebhookSecret", () => {
  it("returns a 64-character hex string", () => {
    const secret = generateWebhookSecret();
    expect(secret).toHaveLength(64);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns unique values on each call", () => {
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a).not.toBe(b);
  });
});

describe("validateWebhookUrl", () => {
  function expectInvalid(result: ReturnType<typeof validateWebhookUrl>): {
    valid: false;
    error: string;
  } {
    expect(result.valid).toBe(false);
    if (result.valid) throw new Error("Expected invalid result");
    return result;
  }

  it("accepts valid HTTPS URLs", () => {
    const result = validateWebhookUrl("https://example.com/webhook");
    expect(result).toEqual({ valid: true });
  });

  it("accepts HTTPS URLs with paths and ports", () => {
    const result = validateWebhookUrl("https://hooks.example.com:8443/v1/ingest");
    expect(result).toEqual({ valid: true });
  });

  it("rejects HTTP URLs", () => {
    const result = expectInvalid(validateWebhookUrl("http://example.com/webhook"));
    expect(result.error).toContain("HTTPS");
  });

  it("rejects localhost hostname", () => {
    const result = expectInvalid(validateWebhookUrl("https://localhost/webhook"));
    expect(result.error).toContain("local");
  });

  it("rejects 127.0.0.1", () => {
    const result = expectInvalid(validateWebhookUrl("https://127.0.0.1/webhook"));
    expect(result.error).toContain("local");
  });

  it("rejects [::1] (IPv6 loopback)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[::1]/webhook"));
    expect(result.error).toContain("local");
  });

  it("rejects private IP 10.0.0.1", () => {
    const result = expectInvalid(validateWebhookUrl("https://10.0.0.1/webhook"));
    expect(result.error).toContain("private");
  });

  it("rejects private IP 172.16.0.1", () => {
    const result = expectInvalid(validateWebhookUrl("https://172.16.0.1/webhook"));
    expect(result.error).toContain("private");
  });

  it("rejects private IP 192.168.1.1", () => {
    const result = expectInvalid(validateWebhookUrl("https://192.168.1.1/webhook"));
    expect(result.error).toContain("private");
  });

  it("rejects cloud metadata IP 169.254.169.254", () => {
    const result = expectInvalid(validateWebhookUrl("https://169.254.169.254/latest/meta-data/"));
    expect(result.error).toContain("private");
  });

  it("rejects 0.0.0.0", () => {
    const result = expectInvalid(validateWebhookUrl("https://0.0.0.0/webhook"));
    expect(result.error).toContain("local");
  });

  it("rejects .local domains (mDNS)", () => {
    const result = expectInvalid(validateWebhookUrl("https://myprinter.local/webhook"));
    expect(result.error).toContain(".local");
  });

  it("rejects invalid URL strings", () => {
    const result = expectInvalid(validateWebhookUrl("not-a-url"));
    expect(result.error).toContain("Invalid URL");
  });

  it("rejects empty string", () => {
    const result = expectInvalid(validateWebhookUrl(""));
    expect(result.error).toContain("Invalid URL");
  });

  it("rejects decimal-encoded IPv4 loopback (http://2130706433/)", () => {
    const result = expectInvalid(validateWebhookUrl("https://2130706433/exfil"));
    expect(result.error).toMatch(/private|local/);
  });

  it("rejects hex-encoded IPv4 loopback (https://0x7f000001/)", () => {
    const result = expectInvalid(validateWebhookUrl("https://0x7f000001/exfil"));
    expect(result.error).toMatch(/private|local/);
  });

  it("rejects short-form IPv4 (https://127.1/)", () => {
    const result = expectInvalid(validateWebhookUrl("https://127.1/exfil"));
    expect(result.error).toMatch(/private|local/);
  });

  it("rejects octal-encoded IPv4 (https://0177.0.0.1/)", () => {
    const result = expectInvalid(validateWebhookUrl("https://0177.0.0.1/exfil"));
    expect(result.error).toMatch(/private|local/);
  });

  it("rejects IPv4-mapped IPv6 with dotted IPv4 (::ffff:127.0.0.1)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[::ffff:127.0.0.1]/exfil"));
    expect(result.error).toContain("private");
  });

  it("rejects IPv4-mapped IPv6 with hex form (::ffff:7f00:1)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[::ffff:7f00:1]/exfil"));
    expect(result.error).toContain("private");
  });

  it("rejects IPv4-mapped IPv6 reaching a private IPv4 range (::ffff:10.0.0.1)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[::ffff:10.0.0.1]/exfil"));
    expect(result.error).toContain("private");
  });

  it("rejects IPv6 unique-local address (fc00::1)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[fc00::1]/exfil"));
    expect(result.error).toContain("private");
  });

  it("rejects IPv6 link-local address (fe80::1)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[fe80::1]/exfil"));
    expect(result.error).toContain("private");
  });

  it("rejects IPv6 unspecified address (::)", () => {
    const result = expectInvalid(validateWebhookUrl("https://[::]/exfil"));
    expect(result.error).toContain("local");
  });

  it("rejects URLs containing userinfo (credential leakage)", () => {
    const result = expectInvalid(
      validateWebhookUrl("https://attacker:password@public.example.com/exfil")
    );
    expect(result.error).toContain("userinfo");
  });

  it("rejects URLs with only a username (no password)", () => {
    const result = expectInvalid(validateWebhookUrl("https://attacker@public.example.com/exfil"));
    expect(result.error).toContain("userinfo");
  });

  it("rejects CGNAT range 100.64.0.0/10", () => {
    const result = expectInvalid(validateWebhookUrl("https://100.64.0.1/exfil"));
    expect(result.error).toContain("private");
  });

  it("accepts public IPv6 addresses", () => {
    const result = validateWebhookUrl("https://[2606:2800:220:1:248:1893:25c8:1946]/ok");
    expect(result).toEqual({ valid: true });
  });
});

describe("signPayload", () => {
  it("produces a valid hex string", async () => {
    const sig = await signPayload('{"test":true}', "my-secret");
    expect(sig).toMatch(/^[0-9a-f]+$/);
    expect(sig).toHaveLength(64);
  });

  it("same input produces same signature (deterministic)", async () => {
    const payload = '{"event":"task.created"}';
    const secret = "deterministic-secret";
    const sig1 = await signPayload(payload, secret);
    const sig2 = await signPayload(payload, secret);
    expect(sig1).toBe(sig2);
  });

  it("different payloads produce different signatures", async () => {
    const secret = "shared-secret";
    const sig1 = await signPayload('{"a":1}', secret);
    const sig2 = await signPayload('{"a":2}', secret);
    expect(sig1).not.toBe(sig2);
  });

  it("different secrets produce different signatures", async () => {
    const payload = '{"data":"same"}';
    const sig1 = await signPayload(payload, "secret-one");
    const sig2 = await signPayload(payload, "secret-two");
    expect(sig1).not.toBe(sig2);
  });
});

describe("deliverWebhook", () => {
  it("records successful delivery and resets consecutiveFailures", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Deliver OK WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://success.example.com/hook",
      secret: "deliver-secret-ok",
      events: JSON.stringify(["task.created"]),
      consecutiveFailures: 3,
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = crypto.randomUUID();
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Test" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const delivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, deliveryId))
      .then((rows) => rows[0]);

    expect(delivery).toBeDefined();
    expect(delivery.success).toBe(true);
    expect(delivery.statusCode).toBe(200);
    expect(delivery.attempts).toBe(1);
    expect(delivery.nextRetryAt).toBeNull();

    const updatedHook = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    expect(updatedHook.consecutiveFailures).toBe(0);
  });

  it("records failed delivery with nextRetryAt when fetch returns 500", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("Internal Server Error", { status: 500 })
    );

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Deliver Fail WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://fail.example.com/hook",
      secret: "deliver-secret-fail",
      events: JSON.stringify(["task.created"]),
      consecutiveFailures: 0,
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = crypto.randomUUID();
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Fail" });

    const delivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, deliveryId))
      .then((rows) => rows[0]);

    expect(delivery).toBeDefined();
    expect(delivery.success).toBe(false);
    expect(delivery.statusCode).toBe(500);
    expect(delivery.attempts).toBe(1);
    expect(delivery.nextRetryAt).not.toBeNull();

    const updatedHook = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    expect(updatedHook.consecutiveFailures).toBe(1);
  });

  it("records failed delivery when fetch throws (timeout/network error)", async () => {
    vi.spyOn(global, "fetch").mockRejectedValue(new Error("The operation was aborted"));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Deliver Timeout WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://timeout.example.com/hook",
      secret: "deliver-secret-timeout",
      events: JSON.stringify(["task.created"]),
      consecutiveFailures: 0,
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = crypto.randomUUID();
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Timeout" });

    const delivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, deliveryId))
      .then((rows) => rows[0]);

    expect(delivery).toBeDefined();
    expect(delivery.success).toBe(false);
    expect(delivery.statusCode).toBeNull();
    expect(delivery.response).toContain("aborted");
    expect(delivery.nextRetryAt).not.toBeNull();
  });

  it("auto-disables webhook after 10 consecutive failures", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response("Service Unavailable", { status: 503 })
    );

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Auto Disable WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://broken.example.com/hook",
      secret: "deliver-secret-disable",
      events: JSON.stringify(["task.created"]),
      active: true,
      consecutiveFailures: 9,
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = crypto.randomUUID();
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Disable" });

    const updatedHook = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    expect(updatedHook.active).toBe(false);
    expect(updatedHook.consecutiveFailures).toBe(10);
  });

  it("does not schedule retries for non-retryable status codes (401, 403)", async () => {
    for (const status of [401, 403, 404, 405, 410]) {
      vi.spyOn(global, "fetch").mockResolvedValue(new Response("Unauthorized", { status }));

      const ws = await seedWorkspace(d1, TEST_USER.id, { name: `NonRetry ${status} WS` });
      const hook = await seedWebhook(d1, ws, {
        url: `https://nonretry-${status}.example.com/hook`,
        secret: `secret-nonretry-${status}`,
        events: JSON.stringify(["task.created"]),
        consecutiveFailures: 0,
      });

      const webhookRow = await db
        .select()
        .from(webhook)
        .where(eq(webhook.id, hook.id))
        .then((rows) => rows[0]);

      const deliveryId = crypto.randomUUID();
      await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Auth Fail" });

      const delivery = await db
        .select()
        .from(webhookDelivery)
        .where(eq(webhookDelivery.id, deliveryId))
        .then((rows) => rows[0]);

      expect(delivery).toBeDefined();
      expect(delivery.success).toBe(false);
      expect(delivery.statusCode).toBe(status);
      expect(delivery.nextRetryAt).toBeNull();
      expect(delivery.maxAttempts).toBe(1);

      vi.restoreAllMocks();
    }
  });

  it("still schedules retries for retryable status codes (500, 502, 503)", async () => {
    for (const status of [500, 502, 503]) {
      vi.spyOn(global, "fetch").mockResolvedValue(new Response("Server Error", { status }));

      const ws = await seedWorkspace(d1, TEST_USER.id, { name: `Retryable ${status} WS` });
      const hook = await seedWebhook(d1, ws, {
        url: `https://retryable-${status}.example.com/hook`,
        secret: `secret-retryable-${status}`,
        events: JSON.stringify(["task.created"]),
        consecutiveFailures: 0,
      });

      const webhookRow = await db
        .select()
        .from(webhook)
        .where(eq(webhook.id, hook.id))
        .then((rows) => rows[0]);

      const deliveryId = crypto.randomUUID();
      await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Server Error" });

      const delivery = await db
        .select()
        .from(webhookDelivery)
        .where(eq(webhookDelivery.id, deliveryId))
        .then((rows) => rows[0]);

      expect(delivery.success).toBe(false);
      expect(delivery.statusCode).toBe(status);
      expect(delivery.nextRetryAt).not.toBeNull();
      expect(delivery.maxAttempts).toBe(5);

      vi.restoreAllMocks();
    }
  });

  it("sends correct webhook headers", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Headers WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://headers.example.com/hook",
      secret: "header-test-secret",
      events: JSON.stringify(["task.created"]),
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = "test-delivery-id-for-headers";
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Headers" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [, calledInit] = fetchSpy.mock.calls[0];
    const headers = (calledInit as RequestInit).headers as Record<string, string>;

    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-Webhook-Event"]).toBe("task.created");
    expect(headers["X-Webhook-Delivery-Id"]).toBe(deliveryId);
    expect(headers["User-Agent"]).toBe("Cadence-Webhooks/1.0");

    expect(headers["X-Webhook-Signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);

    expect(headers["X-Webhook-Timestamp"]).toMatch(/^\d+$/);
  });

  it("includes delivery ID in the payload body envelope", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Envelope WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://envelope.example.com/hook",
      secret: "envelope-secret",
      events: JSON.stringify(["task.created"]),
    });

    const webhookRow = await db
      .select()
      .from(webhook)
      .where(eq(webhook.id, hook.id))
      .then((rows) => rows[0]);

    const deliveryId = "envelope-delivery-id";
    await deliverWebhook(db, webhookRow, deliveryId, "task.created", { title: "Envelope Test" });

    const body = (fetchSpy.mock.calls[0][1] as RequestInit).body as string;
    const parsed = JSON.parse(body) as Record<string, unknown>;

    expect(parsed.id).toBe(deliveryId);
    expect(parsed.title).toBe("Envelope Test");
  });
});

describe("processWebhookRetries", () => {
  it("returns 0 when no pending retries exist", async () => {
    const count = await processWebhookRetries(db);
    expect(count).toBe(0);
  });

  it("processes eligible retries and returns count", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Retry OK WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://retry-ok.example.com/hook",
      secret: "retry-secret-ok",
      events: JSON.stringify(["task.created"]),
      active: true,
      consecutiveFailures: 1,
    });

    const pastRetryAt = new Date(Date.now() - 120_000);
    const delivery = await seedWebhookDelivery(d1, hook.id, {
      event: "task.created",
      payload: JSON.stringify({ id: "retry-delivery", title: "Retry Me" }),
      statusCode: 500,
      response: "error",
      success: false,
      attempts: 1,
      maxAttempts: 5,
      nextRetryAt: pastRetryAt,
    });

    const count = await processWebhookRetries(db);

    expect(count).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).toHaveBeenCalled();

    const updatedDelivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, delivery.id))
      .then((rows) => rows[0]);

    expect(updatedDelivery.success).toBe(true);
    expect(updatedDelivery.attempts).toBe(2);
    expect(updatedDelivery.nextRetryAt).toBeNull();
  });

  it("skips inactive webhooks and clears their retry marker", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Retry Inactive WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://retry-inactive.example.com/hook",
      secret: "retry-secret-inactive",
      events: JSON.stringify(["task.created"]),
      active: false,
      consecutiveFailures: 5,
    });

    const pastRetryAt = new Date(Date.now() - 120_000);
    const delivery = await seedWebhookDelivery(d1, hook.id, {
      event: "task.created",
      payload: JSON.stringify({ id: "skip-delivery", title: "Skip" }),
      statusCode: 500,
      response: "error",
      success: false,
      attempts: 1,
      maxAttempts: 5,
      nextRetryAt: pastRetryAt,
    });

    const count = await processWebhookRetries(db);

    expect(count).toBe(0);
    const updatedDelivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, delivery.id))
      .then((rows) => rows[0]);

    expect(updatedDelivery.nextRetryAt).toBeNull();
    expect(updatedDelivery.success).toBe(false);
  });

  it("stops retrying when a retry attempt receives a non-retryable status code", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Retry NonRetry WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://retry-nonretry.example.com/hook",
      secret: "retry-nonretry-secret",
      events: JSON.stringify(["task.created"]),
      active: true,
      consecutiveFailures: 1,
    });

    const pastRetryAt = new Date(Date.now() - 120_000);
    const delivery = await seedWebhookDelivery(d1, hook.id, {
      event: "task.created",
      payload: JSON.stringify({ id: "nonretry-on-retry", title: "Stop Retrying" }),
      statusCode: 500,
      response: "error",
      success: false,
      attempts: 1,
      maxAttempts: 5,
      nextRetryAt: pastRetryAt,
    });

    const count = await processWebhookRetries(db);
    expect(count).toBeGreaterThanOrEqual(1);

    const updatedDelivery = await db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.id, delivery.id))
      .then((rows) => rows[0]);

    expect(updatedDelivery.success).toBe(false);
    expect(updatedDelivery.statusCode).toBe(401);
    expect(updatedDelivery.nextRetryAt).toBeNull();
    expect(updatedDelivery.maxAttempts).toBe(2);
  });

  it("respects the batch limit of 50", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("OK", { status: 200 }));

    const ws = await seedWorkspace(d1, TEST_USER.id, { name: "Batch Limit WS" });
    const hook = await seedWebhook(d1, ws, {
      url: "https://batch.example.com/hook",
      secret: "batch-secret",
      events: JSON.stringify(["task.created"]),
      active: true,
      consecutiveFailures: 0,
    });

    const pastRetryAt = new Date(Date.now() - 120_000);
    for (let i = 0; i < 60; i++) {
      await seedWebhookDelivery(d1, hook.id, {
        event: "task.created",
        payload: JSON.stringify({ id: `batch-${i}`, index: i }),
        statusCode: 500,
        response: "error",
        success: false,
        attempts: 1,
        maxAttempts: 5,
        nextRetryAt: pastRetryAt,
      });
    }

    const count = await processWebhookRetries(db);

    expect(count).toBeLessThanOrEqual(50);
    expect(count).toBeGreaterThan(0);
  }, 30_000);
});
