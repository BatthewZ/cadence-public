import { logError } from "../log-path";
import type { TelemetryEvent, TelemetrySink } from "./types";

export class AnalyticsEngineSink implements TelemetrySink {
  private readonly dataset: AnalyticsEngineDataset;

  constructor(dataset: AnalyticsEngineDataset) {
    this.dataset = dataset;
  }

  track(event: TelemetryEvent): void {
    try {
      switch (event.type) {
        case "http_request": {
          this.dataset.writeDataPoint({
            indexes: [event.type],
            blobs: [
              event.method,
              event.path,
              event.requestId,
              event.userId ?? "",
              event.workspaceId ?? "",
            ],
            doubles: [event.status, event.durationMs],
          });
          break;
        }

        case "webhook_delivery": {
          this.dataset.writeDataPoint({
            indexes: [event.type],
            blobs: [event.webhookId, event.deliveryId, event.event, event.workspaceId],
            doubles: [
              event.success ? 1 : 0,
              event.statusCode ?? 0,
              event.durationMs,
              event.attempt,
            ],
          });
          break;
        }

        case "webhook_retry": {
          this.dataset.writeDataPoint({
            indexes: [event.type],
            blobs: [event.webhookId, event.deliveryId, event.event, event.workspaceId],
            doubles: [
              event.success ? 1 : 0,
              event.statusCode ?? 0,
              event.durationMs,
              event.attempt,
            ],
          });
          break;
        }

        case "cron_run": {
          this.dataset.writeDataPoint({
            indexes: [event.type],
            blobs: [],
            doubles: [event.durationMs, event.tasksRun, event.errors],
          });
          break;
        }

        case "cron_task": {
          this.dataset.writeDataPoint({
            indexes: [event.type],
            blobs: [event.taskName],
            doubles: [event.durationMs, event.count, event.success ? 1 : 0],
          });
          break;
        }
      }
    } catch (error) {
      logError("[telemetry] Failed to write data point", { event: event.type }, error);
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}
