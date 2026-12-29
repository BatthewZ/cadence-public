import { and, eq, lt, lte, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Database } from "../../../db";
import { webhook, webhookDelivery } from "../../../db/schema/webhook";
import type { WebhookEventType } from "../../../shared/types/webhook";
import { logError, logWarning } from "../log-path";
import type { TelemetrySink } from "../telemetry/types";
import { signPayload, type WebhookRow } from "./utils";

const RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200];
const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length + 1;
const AUTO_DISABLE_THRESHOLD = 10;
const DELIVERY_TIMEOUT_MS = 10_000;
const RETRY_BATCH_LIMIT = 50;
const RETRY_CLAIM_MS = 60_000;
const MAX_RESPONSE_LENGTH = 4096;

const NON_RETRYABLE_STATUS_CODES = new Set([401, 403, 404, 405, 410]);

type DeliveryRow = typeof webhookDelivery.$inferSelect;

interface Attempt {
  deliveryId: string;
  event: string;
  body: string;
  number: number;
}

interface Answer {
  success: boolean;
  statusCode: number | null;
  response: string;
}

type AttemptResult = Pick<
  DeliveryRow,
  | "success"
  | "statusCode"
  | "response"
  | "attempts"
  | "maxAttempts"
  | "nextRetryAt"
  | "lastAttemptAt"
>;

function withJitter(seconds: number): number {
  return Math.round(seconds * (0.8 + Math.random() * 0.4));
}

async function readUpToStoredLength(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", stop);
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < MAX_RESPONSE_LENGTH && !signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return text;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
  return text.slice(0, MAX_RESPONSE_LENGTH);
}

async function send(target: WebhookRow, attempt: Attempt, sentAt: Date): Promise<Answer> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
  try {
    const signature = await signPayload(attempt.body, target.secret);
    const response = await fetch(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Signature": `sha256=${signature}`,
        "X-Webhook-Event": attempt.event,
        "X-Webhook-Delivery-Id": attempt.deliveryId,
        "X-Webhook-Timestamp": Math.floor(sentAt.getTime() / 1000).toString(),
        "User-Agent": "Cadence-Webhooks/1.0",
      },
      body: attempt.body,
      signal: controller.signal,
    });

    return {
      success: response.ok,
      statusCode: response.status,
      response: await readUpToStoredLength(response, controller.signal),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown delivery error";
    return { success: false, statusCode: null, response: message.slice(0, MAX_RESPONSE_LENGTH) };
  } finally {
    clearTimeout(timeoutId);
  }
}

function resultOf(answer: Answer, attemptNumber: number, sentAt: Date): AttemptResult {
  const refusedForGood =
    answer.statusCode !== null && NON_RETRYABLE_STATUS_CODES.has(answer.statusCode);
  const maxAttempts = refusedForGood ? attemptNumber : MAX_ATTEMPTS;
  const willRetry = !answer.success && attemptNumber < maxAttempts;

  return {
    ...answer,
    attempts: attemptNumber,
    maxAttempts,
    nextRetryAt: willRetry
      ? new Date(sentAt.getTime() + withJitter(RETRY_DELAYS_SECONDS[attemptNumber - 1]) * 1000)
      : null,
    lastAttemptAt: sentAt,
  };
}

function failureCountUpdate(db: Database, webhookId: string, success: boolean, sentAt: Date) {
  const failures = sql<number>`${webhook.consecutiveFailures} + 1`;
  return db
    .update(webhook)
    .set(
      success
        ? { consecutiveFailures: 0, updatedAt: sentAt }
        : {
            consecutiveFailures: failures,
            active: sql`CASE WHEN ${failures} >= ${AUTO_DISABLE_THRESHOLD} THEN 0 ELSE ${webhook.active} END`,
            updatedAt: sentAt,
          }
    )
    .where(eq(webhook.id, webhookId))
    .returning({ consecutiveFailures: webhook.consecutiveFailures });
}

async function attemptDelivery(
  db: Database,
  target: WebhookRow,
  attempt: Attempt,
  recordResult: (result: AttemptResult) => BatchItem<"sqlite">,
  sink?: TelemetrySink
): Promise<void> {
  const sentAt = new Date();
  const answer = await send(target, attempt, sentAt);

  sink?.track({
    type: attempt.number === 1 ? "webhook_delivery" : "webhook_retry",
    webhookId: target.id,
    deliveryId: attempt.deliveryId,
    event: attempt.event,
    success: answer.success,
    statusCode: answer.statusCode,
    durationMs: Date.now() - sentAt.getTime(),
    attempt: attempt.number,
    workspaceId: target.workspaceId,
  });

  const result = resultOf(answer, attempt.number, sentAt);
  if (!result.success && result.maxAttempts === attempt.number && attempt.number < MAX_ATTEMPTS) {
    logWarning("[webhooks] Delivery received non-retryable status — no more retries", {
      webhookId: target.id,
      deliveryId: attempt.deliveryId,
      statusCode: result.statusCode,
    });
  }

  const [, [counted]] = await db.batch([
    recordResult(result),
    failureCountUpdate(db, target.id, result.success, sentAt),
  ]);
  if (counted?.consecutiveFailures === AUTO_DISABLE_THRESHOLD) {
    logWarning(
      `[webhooks] Auto-disabling webhook after ${AUTO_DISABLE_THRESHOLD} consecutive failures`,
      { webhookId: target.id }
    );
  }
}

export async function deliverWebhook(
  db: Database,
  webhookRow: WebhookRow,
  deliveryId: string,
  event: WebhookEventType,
  payload: Record<string, unknown>,
  sink?: TelemetrySink
): Promise<void> {
  const body = JSON.stringify({ ...payload, id: deliveryId });

  try {
    await attemptDelivery(
      db,
      webhookRow,
      { deliveryId, event, body, number: 1 },
      (result) =>
        db.insert(webhookDelivery).values({
          ...result,
          id: deliveryId,
          webhookId: webhookRow.id,
          event,
          payload: body,
          createdAt: result.lastAttemptAt,
        }),
      sink
    );
  } catch (error) {
    logError(
      "[webhooks] Failed to record delivery",
      { webhookId: webhookRow.id, deliveryId },
      error
    );
  }
}

async function claimRetry(
  db: Database,
  delivery: DeliveryRow,
  dueBy: Date
): Promise<WebhookRow | undefined> {
  const [claimed, [target]] = await db.batch([
    db
      .update(webhookDelivery)
      .set({ nextRetryAt: new Date(Date.now() + RETRY_CLAIM_MS) })
      .where(
        and(
          eq(webhookDelivery.id, delivery.id),
          eq(webhookDelivery.success, false),
          eq(webhookDelivery.attempts, delivery.attempts),
          lte(webhookDelivery.nextRetryAt, dueBy)
        )
      )
      .returning({ id: webhookDelivery.id }),
    db.select().from(webhook).where(eq(webhook.id, delivery.webhookId)),
  ]);
  return claimed.length > 0 ? target : undefined;
}

export async function processWebhookRetries(db: Database, sink?: TelemetrySink): Promise<number> {
  const startedAt = new Date();

  const due = await db
    .select()
    .from(webhookDelivery)
    .where(
      and(
        eq(webhookDelivery.success, false),
        lte(webhookDelivery.nextRetryAt, startedAt),
        lt(webhookDelivery.attempts, webhookDelivery.maxAttempts)
      )
    )
    .limit(RETRY_BATCH_LIMIT);

  let processedCount = 0;

  for (const delivery of due) {
    const target = await claimRetry(db, delivery, startedAt);
    if (!target) continue;

    if (!target.active) {
      await db
        .update(webhookDelivery)
        .set({ nextRetryAt: null, lastAttemptAt: startedAt })
        .where(eq(webhookDelivery.id, delivery.id));
      continue;
    }

    await attemptDelivery(
      db,
      target,
      {
        deliveryId: delivery.id,
        event: delivery.event,
        body: delivery.payload,
        number: delivery.attempts + 1,
      },
      (result) => db.update(webhookDelivery).set(result).where(eq(webhookDelivery.id, delivery.id)),
      sink
    );
    processedCount++;
  }

  return processedCount;
}
