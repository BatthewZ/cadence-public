import { createDb } from "../../db";
import type { AppBindings } from "../env";
import { logError, logInfo } from "../lib/log-path";
import { createTelemetrySink } from "../lib/telemetry";
import type { TelemetrySink } from "../lib/telemetry/types";
import { processWebhookRetries } from "../lib/webhooks";
import { processScheduledTokenRevocations } from "./api-token-revocation";
import { cleanupAuthTables } from "./auth-cleanup";
import { cleanupIdempotencyKeys } from "./idempotency-key-cleanup";
import { cleanupInvitations } from "./invitation-cleanup";
import { cleanupNotifications } from "./notification-cleanup";
import { cleanupTaskActivity } from "./task-activity-cleanup";
import { cleanupWebhookDeliveries } from "./webhook-cleanup";

async function runTask(
  name: string,
  fn: () => Promise<number>,
  sink?: TelemetrySink
): Promise<{ success: boolean }> {
  const start = Date.now();
  try {
    const count = await fn();
    if (count > 0) {
      logInfo(`[scheduled] ${name}`, { count });
    }
    sink?.track({
      type: "cron_task",
      taskName: name,
      durationMs: Date.now() - start,
      count,
      success: true,
    });
    return { success: true };
  } catch (error) {
    logError(`[scheduled] ${name} failed`, {}, error);
    sink?.track({
      type: "cron_task",
      taskName: name,
      durationMs: Date.now() - start,
      count: 0,
      success: false,
    });
    return { success: false };
  }
}

export async function handleScheduled(_event: ScheduledEvent, env: AppBindings): Promise<void> {
  const db = createDb(env.DB);
  const sink = createTelemetrySink(env);
  const cronStart = Date.now();
  let tasksRun = 0;
  let errors = 0;

  const track = async (name: string, fn: () => Promise<number>) => {
    const result = await runTask(name, fn, sink);
    tasksRun++;
    if (!result.success) errors++;
  };

  await track("Processed webhook retries", () => processWebhookRetries(db, sink));
  await track("Cleaned up old webhook deliveries", () => cleanupWebhookDeliveries(db));
  await track("Cleaned up expired auth records", () => cleanupAuthTables(db));
  await track("Cleaned up old notifications", () => cleanupNotifications(db));
  await track("Cleaned up old task activity records", () => cleanupTaskActivity(db));
  await track("Cleaned up expired invitations", () => cleanupInvitations(db));
  await track("api-token-revocation", () => processScheduledTokenRevocations(db));
  await track("Cleaned up expired idempotency keys", () => cleanupIdempotencyKeys(db));

  sink.track({
    type: "cron_run",
    durationMs: Date.now() - cronStart,
    tasksRun,
    errors,
  });

  await sink.flush();
}
