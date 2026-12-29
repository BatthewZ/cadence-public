/// <reference types="@cloudflare/workers-types" />
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb, type Database } from "../../../db";
import { webhook, webhookDelivery } from "../../../db/schema/webhook";
import {
  createTestD1,
  seedUser,
  seedWebhook,
  seedWebhookDelivery,
  seedWorkspace,
  TEST_USER,
} from "../../test-utils";
import type { TelemetryEvent, TelemetrySink } from "../telemetry/types";
import { deliverWebhook, processWebhookRetries } from "./delivery";
import { signPayload } from "./utils";

const SECRET = "delivery-test-secret";

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;
let workspaceId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1, TEST_USER);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  db = createDb(d1);
  await db.delete(webhookDelivery);
  await db.delete(webhook);
});

afterEach(() => {
  vi.restoreAllMocks();
});

type HookOptions = Parameters<typeof seedWebhook>[2];
type DeliveryOptions = Parameters<typeof seedWebhookDelivery>[2];

function seedHook(opts?: HookOptions) {
  return seedWebhook(d1, workspaceId, { secret: SECRET, ...opts });
}

async function seedDueRetries(webhookId: string, count: number, opts?: DeliveryOptions) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const { id } = await seedWebhookDelivery(d1, webhookId, {
      payload: JSON.stringify({ event: "task.created", index: i }),
      statusCode: 500,
      response: "error",
      success: false,
      attempts: 1,
      maxAttempts: 5,
      nextRetryAt: new Date(Date.now() - 120_000),
      ...opts,
    });
    ids.push(id);
  }
  return ids;
}

async function readHook(id: string) {
  const [row] = await db.select().from(webhook).where(eq(webhook.id, id));
  return row;
}

async function readDelivery(id: string) {
  const [row] = await db.select().from(webhookDelivery).where(eq(webhookDelivery.id, id));
  return row;
}

function respondWith(status: number) {
  return vi
    .spyOn(global, "fetch")
    .mockImplementation(() => Promise.resolve(new Response("body", { status })));
}

function requestedUrl(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}

function dbUnavailableWhen(isDown: () => boolean): Database {
  return createDb(
    new Proxy(d1, {
      get(target, property) {
        if (isDown()) throw new Error("D1 unavailable");
        const member: unknown = Reflect.get(target, property);
        return member instanceof Function ? (member.bind(target) as unknown) : member;
      },
    })
  );
}

function sentDeliveryIds(fetchSpy: ReturnType<typeof respondWith>): string[] {
  return fetchSpy.mock.calls.map(([, init]) =>
    String(new Headers(init?.headers).get("X-Webhook-Delivery-Id"))
  );
}

describe("consecutive failure counter", () => {
  it("counts every failure in one retry batch", async () => {
    respondWith(500);
    const hook = await seedHook();
    await seedDueRetries(hook.id, 9);

    await processWebhookRetries(db);

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 9, active: true });
  });

  it("carries the count from one retry batch to the next", async () => {
    respondWith(500);
    const hook = await seedHook();
    await seedDueRetries(hook.id, 4);
    await processWebhookRetries(db);
    await seedDueRetries(hook.id, 5);
    await processWebhookRetries(db);

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 9, active: true });
  });

  it("counts concurrent first deliveries that all read the webhook before any failed", async () => {
    respondWith(500);
    const hook = await seedHook();
    const snapshot = await readHook(hook.id);

    await Promise.all(
      Array.from({ length: 9 }, () =>
        deliverWebhook(db, snapshot, crypto.randomUUID(), "task.created", {})
      )
    );

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 9, active: true });
  });

  it("counts first deliveries and a retry batch running at the same time", async () => {
    respondWith(500);
    const hook = await seedHook();
    const snapshot = await readHook(hook.id);
    await seedDueRetries(hook.id, 4);

    await Promise.all([
      processWebhookRetries(db),
      ...Array.from({ length: 5 }, () =>
        deliverWebhook(db, snapshot, crypto.randomUUID(), "task.created", {})
      ),
    ]);

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 9, active: true });
  });

  it("restarts from a success in the middle of a retry batch", async () => {
    const hook = await seedHook({ consecutiveFailures: 7 });
    await seedDueRetries(hook.id, 5);
    let calls = 0;
    vi.spyOn(global, "fetch").mockImplementation(() => {
      calls++;
      return Promise.resolve(new Response("body", { status: calls === 3 ? 200 : 500 }));
    });

    await processWebhookRetries(db);

    expect(calls).toBe(5);
    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 2, active: true });
  });

  it("keeps a reset when a failure arrives from a delivery started before it", async () => {
    const hook = await seedHook({ consecutiveFailures: 9 });
    const beforeReset = await readHook(hook.id);

    respondWith(200);
    await deliverWebhook(db, beforeReset, crypto.randomUUID(), "task.created", {});
    respondWith(500);
    await deliverWebhook(db, beforeReset, crypto.randomUUID(), "task.created", {});

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 1, active: true });
  });

  it("keeps a reset that lands while a retry is in flight", async () => {
    const hook = await seedHook({ consecutiveFailures: 9 });
    await seedDueRetries(hook.id, 1);
    vi.spyOn(global, "fetch").mockImplementation(async () => {
      await db.update(webhook).set({ consecutiveFailures: 0 }).where(eq(webhook.id, hook.id));
      return new Response("body", { status: 500 });
    });

    await processWebhookRetries(db);

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 1, active: true });
  });

  it("does not re-enable a disabled webhook when a late delivery succeeds", async () => {
    const hook = await seedHook();
    const whileActive = await readHook(hook.id);
    await db
      .update(webhook)
      .set({ active: false, consecutiveFailures: 10 })
      .where(eq(webhook.id, hook.id));

    respondWith(200);
    await deliverWebhook(db, whileActive, crypto.randomUUID(), "task.created", {});

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 0, active: false });
  });
});

describe("auto-disable", () => {
  it("disables on the tenth concurrent first-delivery failure", async () => {
    respondWith(500);
    const hook = await seedHook();
    const snapshot = await readHook(hook.id);

    await Promise.all(
      Array.from({ length: 10 }, () =>
        deliverWebhook(db, snapshot, crypto.randomUUID(), "task.created", {})
      )
    );

    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 10, active: false });
  });

  it("stops sending a webhook's deliveries once a full retry batch disables it", async () => {
    const fetchSpy = respondWith(500);
    const hook = await seedHook();
    const ids = await seedDueRetries(hook.id, 50);

    const processed = await processWebhookRetries(db);

    expect(processed).toBe(10);
    expect(fetchSpy).toHaveBeenCalledTimes(10);
    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 10, active: false });

    const sent = new Set(sentDeliveryIds(fetchSpy));
    const unsent = ids.filter((id) => !sent.has(id));
    expect(unsent).toHaveLength(40);
    for (const id of unsent) {
      expect(await readDelivery(id)).toMatchObject({
        attempts: 1,
        success: false,
        nextRetryAt: null,
      });
    }
  }, 30_000);

  it("keeps delivering other webhooks after one in the batch is disabled", async () => {
    const broken = await seedHook({ url: "https://broken.example.com/", consecutiveFailures: 9 });
    const healthy = await seedHook({ url: "https://healthy.example.com/" });
    await seedDueRetries(broken.id, 3);
    await seedDueRetries(healthy.id, 3);
    const urls: string[] = [];
    vi.spyOn(global, "fetch").mockImplementation((input) => {
      const url = requestedUrl(input);
      urls.push(url);
      return Promise.resolve(new Response("body", { status: url.includes("broken") ? 500 : 200 }));
    });

    expect(await processWebhookRetries(db)).toBe(4);

    expect(urls.filter((url) => url.includes("broken"))).toHaveLength(1);
    expect(urls.filter((url) => url.includes("healthy"))).toHaveLength(3);
  });

  it("stops sending when someone disables the webhook during the batch", async () => {
    const hook = await seedHook();
    await seedDueRetries(hook.id, 3);
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(async () => {
      await db.update(webhook).set({ active: false }).where(eq(webhook.id, hook.id));
      return new Response("body", { status: 200 });
    });

    expect(await processWebhookRetries(db)).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("overlapping retry runs", () => {
  it("send each due delivery once and count each failure once", async () => {
    const fetchSpy = respondWith(500);
    const hook = await seedHook();
    const ids = await seedDueRetries(hook.id, 6);

    const counts = await Promise.all([processWebhookRetries(db), processWebhookRetries(db)]);

    expect(sentDeliveryIds(fetchSpy).sort()).toEqual([...ids].sort());
    expect(counts[0] + counts[1]).toBe(6);
    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 6, active: true });
  });
});

describe("webhook deleted during a retry batch", () => {
  it("does not stop the other webhooks' retries", async () => {
    const doomed = await seedHook({ url: "https://doomed.example.com/" });
    const other = await seedHook({ url: "https://other.example.com/" });
    await seedDueRetries(doomed.id, 2);
    await seedDueRetries(other.id, 2);
    const urls: string[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = requestedUrl(input);
      urls.push(url);
      if (url.includes("doomed")) await db.delete(webhook).where(eq(webhook.id, doomed.id));
      return new Response("body", { status: 500 });
    });

    await processWebhookRetries(db);

    expect(urls.filter((url) => url.includes("other"))).toHaveLength(2);
    expect(await readHook(other.id)).toMatchObject({ consecutiveFailures: 2 });
  });
});

describe("one attempt, first or retried", () => {
  const ATTEMPTS = [
    { attempt: 1, retryInSeconds: 60 },
    { attempt: 2, retryInSeconds: 300 },
    { attempt: 3, retryInSeconds: 1800 },
    { attempt: 4, retryInSeconds: 7200 },
    { attempt: 5, retryInSeconds: null },
  ];

  async function runAttempt(attempt: number, sink?: TelemetrySink) {
    const hook = await seedHook();
    if (attempt === 1) {
      const id = crypto.randomUUID();
      const row = await readHook(hook.id);
      await deliverWebhook(db, row, id, "task.created", { title: "A" }, sink);
      return id;
    }
    const [id] = await seedDueRetries(hook.id, 1, { attempts: attempt - 1 });
    await processWebhookRetries(db, sink);
    return id;
  }

  it.each(ATTEMPTS)(
    "attempt $attempt failing schedules the next in $retryInSeconds seconds, give or take jitter",
    async ({ attempt, retryInSeconds }) => {
      respondWith(503);
      for (const [random, factor] of [
        [0, 0.8],
        [0.5, 1],
      ]) {
        vi.spyOn(Math, "random").mockReturnValue(random);
        const delivery = await readDelivery(await runAttempt(attempt));

        expect(delivery).toMatchObject({
          success: false,
          statusCode: 503,
          response: "body",
          attempts: attempt,
          maxAttempts: 5,
        });
        const delay =
          delivery.nextRetryAt &&
          (delivery.nextRetryAt.getTime() - delivery.lastAttemptAt.getTime()) / 1000;
        if (retryInSeconds === null) {
          expect(delay).toBeNull();
        } else {
          expect(Math.abs(Number(delay) - retryInSeconds * factor)).toBeLessThanOrEqual(1);
        }
      }
    }
  );

  it.each(
    [401, 403, 404, 405, 410].flatMap((status) => [1, 3].map((attempt) => ({ status, attempt })))
  )("attempt $attempt answered $status is final and still counts", async ({ status, attempt }) => {
    respondWith(status);
    const delivery = await readDelivery(await runAttempt(attempt));

    expect(delivery).toMatchObject({
      success: false,
      statusCode: status,
      attempts: attempt,
      maxAttempts: attempt,
      nextRetryAt: null,
    });
    expect(await readHook(delivery.webhookId)).toMatchObject({ consecutiveFailures: 1 });
  });

  it.each([1, 3])("attempt %i succeeding records the response", async (attempt) => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("x".repeat(5000), { status: 202 }));
    const delivery = await readDelivery(await runAttempt(attempt));

    expect(delivery).toMatchObject({
      success: true,
      statusCode: 202,
      response: "x".repeat(4096),
      attempts: attempt,
      maxAttempts: 5,
      nextRetryAt: null,
    });
  });

  it.each([1, 3])("attempt %i sends the documented headers over the stored body", async (n) => {
    const fetchSpy = respondWith(200);
    const delivery = await readDelivery(await runAttempt(n));

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://example.com/webhook");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(delivery.payload);
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      "X-Webhook-Signature": `sha256=${await signPayload(delivery.payload, SECRET)}`,
      "X-Webhook-Event": "task.created",
      "X-Webhook-Delivery-Id": delivery.id,
      "X-Webhook-Timestamp": String(delivery.lastAttemptAt.getTime() / 1000),
      "User-Agent": "Cadence-Webhooks/1.0",
    });
  });

  it.each([
    { attempt: 1, type: "webhook_delivery" },
    { attempt: 3, type: "webhook_retry" },
  ])("attempt $attempt is tracked as $type", async ({ attempt, type }) => {
    respondWith(500);
    const events: TelemetryEvent[] = [];
    const sink: TelemetrySink = {
      track: (event) => void events.push(event),
      flush: () => Promise.resolve(),
    };
    const deliveryId = await runAttempt(attempt, sink);

    expect(events).toEqual([
      expect.objectContaining({ type, deliveryId, attempt, success: false, statusCode: 500 }),
    ]);
  });

  it.each([1, 3])(
    "attempt %i is aborted after ten seconds and retried later",
    async (attempt) => {
      const abortedAfterMs: number[] = [];
      vi.spyOn(global, "fetch").mockImplementation((_input, init) => {
        const startedAt = Date.now();
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortedAfterMs.push(Date.now() - startedAt);
            reject(new Error("The operation was aborted"));
          });
        });
      });

      const delivery = await readDelivery(await runAttempt(attempt));

      expect(abortedAfterMs).toHaveLength(1);
      expect(abortedAfterMs[0]).toBeGreaterThanOrEqual(9_900);
      expect(abortedAfterMs[0]).toBeLessThan(11_000);
      expect(delivery).toMatchObject({
        success: false,
        statusCode: null,
        response: "The operation was aborted",
        attempts: attempt,
      });
      expect(delivery.nextRetryAt).not.toBeNull();
    },
    20_000
  );
});

describe("retry job errors", () => {
  it("rejects when the due deliveries cannot be read", async () => {
    const down = dbUnavailableWhen(() => true);

    await expect(processWebhookRetries(down)).rejects.toThrow();
  });

  it("rejects when an outcome cannot be recorded, leaving the delivery to be retried", async () => {
    const hook = await seedHook();
    const [id] = await seedDueRetries(hook.id, 1);
    let sent = false;
    vi.spyOn(global, "fetch").mockImplementation(() => {
      sent = true;
      return Promise.resolve(new Response("body", { status: 500 }));
    });

    await expect(processWebhookRetries(dbUnavailableWhen(() => sent))).rejects.toThrow();

    expect(sent).toBe(true);
    const delivery = await readDelivery(id);
    expect(delivery).toMatchObject({ attempts: 1, success: false });
    expect(delivery.nextRetryAt).not.toBeNull();
    expect(await readHook(hook.id)).toMatchObject({ consecutiveFailures: 0 });
  });
});

describe("a receiver whose response body never ends", () => {
  function endlessResponse(firstChunk: string) {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode(firstChunk)),
      cancel: () => {
        cancelled = true;
      },
    });
    return { response: new Response(body, { status: 200 }), wasCancelled: () => cancelled };
  }

  it("counts as delivered by its status, within the attempt's time limit", async () => {
    const { response, wasCancelled } = endlessResponse("thanks");
    vi.spyOn(global, "fetch").mockResolvedValue(response);
    const { id } = await seedHook();

    await deliverWebhook(db, await readHook(id), "slow-body", "task.created", {});

    expect(await readDelivery("slow-body")).toMatchObject({
      success: true,
      statusCode: 200,
      response: "thanks",
    });
    expect(wasCancelled()).toBe(true);
  }, 15_000);

  it("stops being read as soon as the stored length is reached", async () => {
    const { response, wasCancelled } = endlessResponse("x".repeat(5_000));
    vi.spyOn(global, "fetch").mockResolvedValue(response);
    const { id } = await seedHook();

    await deliverWebhook(db, await readHook(id), "large-body", "task.created", {});

    expect((await readDelivery("large-body")).response).toHaveLength(4096);
    expect(wasCancelled()).toBe(true);
  }, 2_000);
});
