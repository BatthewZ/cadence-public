import type { Context } from "hono";

import type { AppEnv } from "../env";
import { logError } from "./log-path";

export class DeferredFailure {
  constructor(readonly error: unknown) {}
}

export function deferWork(c: Context<AppEnv>, work: () => Promise<unknown>): void {
  const run = () =>
    work().then(
      () => undefined,
      (error: unknown) => {
        logError("[defer] deferred work failed", {}, error, c);
        return new DeferredFailure(error);
      }
    );

  let ctx: ExecutionContext;
  try {
    ctx = c.executionCtx;
  } catch {
    void run();
    return;
  }
  ctx.waitUntil(run());
}
