import type { TelemetryEvent, TelemetrySink } from "./types";

export class NoopSink implements TelemetrySink {
  track(event: TelemetryEvent): void {
    void event;
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}
