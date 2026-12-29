import type { TelemetryEvent, TelemetrySink } from "./types";

export class ConsoleSink implements TelemetrySink {
  track(event: TelemetryEvent): void {
    try {
      console.log(JSON.stringify({ _tag: "telemetry", ...event }));
    } catch (err) {
      console.error(
        "[telemetry] Failed to write event:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}
