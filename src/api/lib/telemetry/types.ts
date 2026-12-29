import type { LoggablePath } from "../log-path";

export type TelemetryEvent =
  HttpRequestEvent | WebhookDeliveryEvent | WebhookRetryEvent | CronRunEvent | CronTaskEvent;

export interface HttpRequestEvent {
  type: "http_request";
  method: string;
  path: LoggablePath;
  status: number;
  durationMs: number;
  requestId: string;
  userId?: string | null;
  workspaceId?: string | null;
}

export interface WebhookDeliveryEvent {
  type: "webhook_delivery";
  webhookId: string;
  deliveryId: string;
  event: string;
  success: boolean;
  statusCode: number | null;
  durationMs: number;
  attempt: number;
  workspaceId: string;
}

export interface WebhookRetryEvent {
  type: "webhook_retry";
  webhookId: string;
  deliveryId: string;
  event: string;
  success: boolean;
  statusCode: number | null;
  durationMs: number;
  attempt: number;
  workspaceId: string;
}

export interface CronRunEvent {
  type: "cron_run";
  durationMs: number;
  tasksRun: number;
  errors: number;
}

export interface CronTaskEvent {
  type: "cron_task";
  taskName: string;
  durationMs: number;
  count: number;
  success: boolean;
}

export interface TelemetrySink {
  track(event: TelemetryEvent): void;
  flush(): Promise<void>;
}
