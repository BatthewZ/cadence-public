import { format } from "node:util";

import type { Context } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../env";
import { DeferredFailure, deferWork } from "./defer";

const PRIVATE_VALUE = "a-private-value";

const failingWork = () =>
  Promise.reject(new Error(`Failed query: insert into x values (?)\nparams: ${PRIVATE_VALUE}`));

function contextWith(executionCtx: () => ExecutionContext) {
  return {
    req: { url: "http://localhost/api/tasks", path: "/api/tasks" },
    get executionCtx() {
      return executionCtx();
    },
  } as unknown as Context<AppEnv>;
}

function contextCollecting(pending: Promise<unknown>[]) {
  return contextWith(
    () =>
      ({
        waitUntil: (work: Promise<unknown>) => pending.push(work),
      }) as unknown as ExecutionContext
  );
}

describe("what deferWork gives to waitUntil", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function outcomeOf(work: () => Promise<unknown>): Promise<unknown> {
    const pending: Promise<unknown>[] = [];
    deferWork(contextCollecting(pending), work);
    expect(pending).toHaveLength(1);
    return pending[0];
  }

  it("resolves to the error of work that failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("no row");

    const outcome = await outcomeOf(() => Promise.reject(error));

    expect(outcome).toBeInstanceOf(DeferredFailure);
    expect((outcome as DeferredFailure).error).toBe(error);
  });

  it("resolves to nothing when the work succeeded, whatever it returned", async () => {
    expect(await outcomeOf(() => Promise.resolve(new Error("a value, not a failure")))).toBe(
      undefined
    );
  });
});

describe("deferWork reports failed work without its query values", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["in the background", true],
    ["inline, with no execution context", false],
  ])("%s", async (_, hasContext) => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const pending: Promise<unknown>[] = [];
    const c = hasContext
      ? contextCollecting(pending)
      : contextWith(() => {
          throw new Error("This context has no ExecutionContext");
        });

    deferWork(c, failingWork);
    await Promise.all(pending);
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledOnce());

    const line = errorSpy.mock.calls.map((args: unknown[]) => format(...args)).join("\n");
    expect(line).toContain("[defer] deferred work failed");
    expect(line).not.toContain(PRIVATE_VALUE);
    expect(line).toContain("params: [redacted]");
  });
});
