import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../env";
import { deferWork } from "../lib/defer";
import { jsonRequest, sendAndSettle } from "./request-helpers";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function appDeferring(...work: (() => Promise<unknown>)[]) {
  return new Hono<AppEnv>().post("/", (c) => {
    for (const each of work) deferWork(c, each);
    return c.json({ ok: true }, 201);
  });
}

const failWith = (error: unknown) => async () => {
  await wait(1);
  throw error;
};

const post = () => jsonRequest("POST", "/");

describe("sendAndSettle", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves with the response once the deferred work is done", async () => {
    const done = vi.fn();
    const app = appDeferring(() => wait(5).then(done));

    const res = await sendAndSettle(app, post());

    expect(res.status).toBe(201);
    expect(done).toHaveBeenCalledOnce();
  });

  it("throws the very error the deferred work failed with", async () => {
    const error = new Error("no row");

    await expect(sendAndSettle(appDeferring(failWith(error)), post())).rejects.toBe(error);
  });

  it("throws when the work failed with something other than an Error", async () => {
    await expect(sendAndSettle(appDeferring(failWith(undefined)), post())).rejects.toBeUndefined();
  });

  it("throws the error of work that other deferred work scheduled", async () => {
    const app = new Hono<AppEnv>().post("/", (c) => {
      deferWork(c, async () => {
        await wait(1);
        deferWork(c, failWith(new Error("no row")));
      });
      return c.json({ ok: true });
    });

    await expect(sendAndSettle(app, post())).rejects.toThrow("no row");
  });

  it("finishes the remaining work before it throws", async () => {
    const done = vi.fn();
    const app = appDeferring(failWith(new Error("no row")), () => wait(10).then(done));

    await expect(sendAndSettle(app, post())).rejects.toThrow("no row");

    expect(done).toHaveBeenCalledOnce();
  });

  it("blames only the request whose work failed when two overlap", async () => {
    const [failed, succeeded] = await Promise.allSettled([
      sendAndSettle(appDeferring(failWith(new Error("no row"))), post()),
      sendAndSettle(
        appDeferring(() => wait(5)),
        post()
      ),
    ]);

    expect(failed.status).toBe("rejected");
    expect(succeeded.status).toBe("fulfilled");
  });

  describe("when the test expects a failure", () => {
    const expectingNoRow = { expectDeferredFailure: "no row" };

    it("resolves with the response", async () => {
      const app = appDeferring(failWith(new Error("no row")));

      const res = await sendAndSettle(app, post(), expectingNoRow);

      expect(res.status).toBe(201);
    });

    it("still throws any other failure", async () => {
      const app = appDeferring(failWith(new Error("no row")), failWith(new Error("no table")));

      await expect(sendAndSettle(app, post(), expectingNoRow)).rejects.toThrow("no table");
    });

    it("throws when nothing failed", async () => {
      const app = appDeferring(() => wait(1));

      await expect(sendAndSettle(app, post(), expectingNoRow)).rejects.toThrow(
        'Expected deferred work to fail with "no row", but it did not'
      );
    });
  });
});
