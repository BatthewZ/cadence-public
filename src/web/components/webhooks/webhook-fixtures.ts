import type { WebhookEventType } from "@/shared/types/webhook";
import type { DeliveryRow, WebhookRow } from "@/web/hooks/use-webhooks";

const CREATED = "2026-01-01T00:00:00.000Z";

export function webhookFixture({
  events = ["task.created", "task.updated"],
  ...overrides
}: Partial<Omit<WebhookRow, "events">> & { events?: WebhookEventType[] } = {}): WebhookRow {
  return {
    id: "wh-1",
    workspaceId: "ws-1",
    projectId: null,
    name: "Build bot",
    url: "https://example.com/hook",
    events: JSON.stringify(events),
    active: true,
    consecutiveFailures: 0,
    createdAt: CREATED,
    updatedAt: CREATED,
    ...overrides,
  };
}

export function deliveryFixture(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return {
    id: "delivery-1",
    webhookId: "wh-1",
    event: "task.completed",
    statusCode: 200,
    success: true,
    response: "ok",
    attempts: 1,
    maxAttempts: 5,
    createdAt: CREATED,
    lastAttemptAt: CREATED,
    ...overrides,
  };
}
