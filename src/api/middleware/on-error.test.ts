import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AppEnv } from "../env";
import { onError } from "./on-error";
import { requestIdMiddleware } from "./request-id";
import { validateBody } from "./validate";

const app = new Hono<AppEnv>()
  .use("*", requestIdMiddleware)
  .get("/broken", () => {
    throw new Error("the database password is hunter2");
  })
  .post("/things", validateBody(z.object({ name: z.string() })), (c) => c.json({ ok: true }));
app.onError(onError);

const log = vi.spyOn(console, "error");

beforeEach(() => {
  log.mockReset().mockImplementation(() => {});
});

afterEach(() => {
  log.mockReset();
});

it("answers an unexpected error with 500, a request id and nothing about the cause", async () => {
  const res = await app.request("/broken");

  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({
    error: "Internal Server Error",
    requestId: expect.stringMatching(/\S/) as string,
  });
  expect(log).toHaveBeenCalledOnce();
});

it("answers a body that isn't JSON with 400, and logs no failure of ours", async () => {
  const res = await app.request("/things", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{oops",
  });

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: "Malformed JSON in request body",
    requestId: expect.stringMatching(/\S/) as string,
  });
  expect(log).not.toHaveBeenCalled();
});
