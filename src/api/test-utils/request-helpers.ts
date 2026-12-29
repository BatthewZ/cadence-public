import type { Hono } from "hono";

import type { AppEnv } from "../env";
import { DeferredFailure } from "../lib/defer";

export function jsonRequest(method: string, path: string, body?: unknown): Request {
  const init: RequestInit = {
    method,
    headers: { "Content-Type": "application/json" },
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

async function failuresOf(deferred: readonly Promise<unknown>[]): Promise<DeferredFailure[]> {
  const failures: DeferredFailure[] = [];
  for (let settled = 0; settled < deferred.length; settled++) {
    const outcome = await deferred[settled].catch((error: unknown) => new DeferredFailure(error));
    if (outcome instanceof DeferredFailure) failures.push(outcome);
  }
  return failures;
}

export async function sendAndSettle(
  app: Hono<AppEnv>,
  request: Request,
  { expectDeferredFailure }: { expectDeferredFailure?: string } = {}
): Promise<Response> {
  const deferred: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (work: Promise<unknown>) => void deferred.push(work),
    passThroughOnException: () => {},
  } as ExecutionContext;
  const res = await app.request(request, undefined, {}, ctx);

  const failures = await failuresOf(deferred);
  const isExpected = ({ error }: DeferredFailure) =>
    expectDeferredFailure !== undefined && String(error).includes(expectDeferredFailure);
  const unexpected = failures.find((failure) => !isExpected(failure));
  if (unexpected) throw unexpected.error;
  if (expectDeferredFailure !== undefined && failures.length === 0) {
    throw new Error(
      `Expected deferred work to fail with "${expectDeferredFailure}", but it did not`
    );
  }
  return res;
}
