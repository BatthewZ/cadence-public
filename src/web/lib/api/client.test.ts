import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_ATTACHMENT_SIZE } from "@/shared/schemas/attachment";

import { setAccountInUse } from "../offline/account";
import { WRITE_TIMEOUT_MS } from "../offline/perform-write";
import { setReadBarrier } from "../offline/read-barrier";
import { api, ApiError, OFFLINE_MESSAGE, OfflineError, setOnUnauthorized } from "./client";
import { deviceChanges } from "./client-writes";

describe("api client", () => {
  beforeEach(() => {
    setOnUnauthorized(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setOnUnauthorized(null);
  });

  function mockFetch(status: number, body: unknown = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: "Status " + status,
        json: () => Promise.resolve(body),
      })
    );
  }

  it("calls onUnauthorized callback when response is 401", async () => {
    const handler = vi.fn();
    setOnUnauthorized(handler);
    mockFetch(401, { error: "Unauthorized" });

    await expect(api("/api/me")).rejects.toThrow();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("does NOT call onUnauthorized for non-401 errors", async () => {
    const handler = vi.fn();
    setOnUnauthorized(handler);

    mockFetch(403, { error: "Forbidden" });
    await expect(api("/api/admin")).rejects.toThrow();

    mockFetch(500, { error: "Internal" });
    await expect(api("/api/fail")).rejects.toThrow();

    expect(handler).not.toHaveBeenCalled();
  });

  it("does NOT call onUnauthorized for a 401 that answers the account this tab has left", async () => {
    const handler = vi.fn();
    setOnUnauthorized(handler);
    mockFetch(401, { error: "Unauthorized" });
    setAccountInUse("ada");
    try {
      const request = api("/api/me");
      setAccountInUse("bob");
      await expect(request).rejects.toMatchObject({ code: "account_mismatch" });
    } finally {
      setAccountInUse(null);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("drops a body that finishes arriving after this tab changed account", async () => {
    setAccountInUse("ada");
    const readBody = vi.fn(() => {
      setAccountInUse("bob");
      return Promise.resolve({ secret: "ada's" });
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: readBody }));
    try {
      await expect(api("/api/me")).rejects.toMatchObject({ code: "account_mismatch" });
    } finally {
      setAccountInUse(null);
    }
    expect(readBody).toHaveBeenCalledOnce();
  });

  it("still throws ApiError after calling the callback", async () => {
    const handler = vi.fn();
    setOnUnauthorized(handler);
    mockFetch(401, { error: "Unauthorized" });

    await expect(api("/api/me")).rejects.toThrowError(ApiError);
    await expect(api("/api/me")).rejects.toMatchObject({
      status: 401,
      message: "Unauthorized",
    });
  });

  it("disables the callback when set to null", async () => {
    const handler = vi.fn();
    setOnUnauthorized(handler);
    setOnUnauthorized(null);
    mockFetch(401, { error: "Unauthorized" });

    await expect(api("/api/me")).rejects.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });

  it("throws normally on 401 when no callback is set", async () => {
    mockFetch(401, { error: "Unauthorized" });

    await expect(api("/api/me")).rejects.toThrowError(ApiError);
    await expect(api("/api/me")).rejects.toMatchObject({
      status: 401,
      message: "Unauthorized",
    });
  });

  it("turns a request that never reached the server into an OfflineError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const error = await api("/api/me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OfflineError);
    expect(error).toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
  });

  it("keeps the server's error code and body on ApiError", async () => {
    mockFetch(409, { error: "Changed", code: "description_conflict", task: { id: "t1" } });

    await expect(api("/api/tasks/t1", { method: "PATCH" })).rejects.toMatchObject({
      status: 409,
      code: "description_conflict",
      body: { task: { id: "t1" } },
    });
  });

  it.each([
    ["a read", () => api.get("/api/projects/p1/tasks")],
    ["a write", () => api.patch("/api/projects/p1/members/m1", { role: "viewer" })],
  ])("holds %s until the edits being sent are answered", async (_, send) => {
    let release = () => undefined as void;
    setReadBarrier(() => new Promise<void>((resolve) => (release = resolve)));
    mockFetch(200, { ok: true });
    try {
      const pending = send();
      await new Promise((resolve) => setTimeout(resolve));
      expect(fetch).not.toHaveBeenCalled();
      release();
      await pending;
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      setReadBarrier(null);
    }
  });

  it("doesn't send what waited for an account this tab has left since", async () => {
    let release = () => undefined as void;
    setReadBarrier(() => new Promise<void>((resolve) => (release = resolve)));
    mockFetch(200, { ok: true });
    setAccountInUse("ada");
    try {
      const pending = api.delete("/api/projects/p1");
      setAccountInUse("bob");
      release();
      await expect(pending).rejects.toMatchObject({ code: "account_mismatch" });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      setAccountInUse(null);
      setReadBarrier(null);
    }
  });

  describe("counting direct writes", () => {
    it.each([
      ["post", () => api.post("/api/x", {})],
      ["put", () => api.put("/api/x", {})],
      ["patch", () => api.patch("/api/x", {})],
      ["delete", () => api.delete("/api/x")],
      ["an upload", () => api.post("/api/x", new FormData())],
      ["the bare call", () => api("/api/x", { method: "POST" })],
    ])("counts %s from the moment it is made until it is answered", async (_, send) => {
      mockFetch(200);
      const made = deviceChanges.made();
      const seen: number[] = [];
      const unsubscribe = deviceChanges.subscribe(() => seen.push(deviceChanges.inProgress()));
      const sent = send();
      expect(deviceChanges.inProgress()).toBe(1);
      expect(deviceChanges.made()).toBe(made + 1);

      await sent;
      unsubscribe();
      expect(deviceChanges.inProgress()).toBe(0);
      expect(seen).toEqual([1, 0]);
    });

    it("stops counting a write that is refused or never reaches the server", async () => {
      mockFetch(500);
      await expect(api.put("/api/x", {})).rejects.toThrow();
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      await expect(api.put("/api/x", {})).rejects.toThrow();
      expect(deviceChanges.inProgress()).toBe(0);
    });

    it("does not count reads", async () => {
      mockFetch(200);
      const made = deviceChanges.made();
      const read = api.get("/api/x");
      expect(deviceChanges.inProgress()).toBe(0);
      await read;
      expect(deviceChanges.made()).toBe(made);
    });
  });

  describe("the time limit on direct writes", () => {
    const MINUTE = 60_000;
    let signals: AbortSignal[];

    const neverAnswer = (_path: string, init: RequestInit) => {
      if (init.signal) signals.push(init.signal);
      return new Promise<Response>(() => undefined);
    };

    const outcomeOf = (request: Promise<unknown>) => {
      const seen = { outcome: "waiting" as unknown };
      request.then(
        (value) => (seen.outcome = value),
        (error: unknown) => (seen.outcome = error)
      );
      return seen;
    };

    const upload = (bytes: number) => {
      const body = new FormData();
      body.append("file", new File([new Uint8Array(bytes)], "report.pdf"));
      return api.post("/api/tasks/t1/attachments", body);
    };

    beforeEach(() => {
      signals = [];
      vi.useFakeTimers();
      vi.stubGlobal("fetch", vi.fn(neverAnswer));
    });

    afterEach(() => vi.useRealTimers());

    it("fails a write that is never answered as a lost connection does, and stops counting it", async () => {
      const write = outcomeOf(api.patch("/api/projects/p1/members/m1", { role: "viewer" }));
      await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - 1);
      expect(write.outcome).toBe("waiting");
      expect(deviceChanges.inProgress()).toBe(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(write.outcome).toBeInstanceOf(OfflineError);
      expect(deviceChanges.inProgress()).toBe(0);
      expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    });

    it("covers a reply that starts but never finishes", async () => {
      const json = () => new Promise(() => undefined);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json }));
      const write = outcomeOf(api.delete("/api/projects/p1"));
      await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
      expect(write.outcome).toBeInstanceOf(OfflineError);
      expect(deviceChanges.inProgress()).toBe(0);
    });

    it("lets the largest file through on a slow connection", async () => {
      const bytesPerSecondAt256Kbit = 32 * 1024;
      const secondsToSend = MAX_ATTACHMENT_SIZE / bytesPerSecondAt256Kbit;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_path: string, { signal }: RequestInit) =>
            new Promise<Response>((resolve, reject) => {
              signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
              setTimeout(() => resolve(Response.json({ saved: true })), secondsToSend * 1000);
            })
        )
      );
      const sending = outcomeOf(upload(MAX_ATTACHMENT_SIZE));
      await vi.advanceTimersByTimeAsync(secondsToSend * 1000);
      expect(sending.outcome).toEqual({ saved: true });
    });

    it("gives up on an upload that is never answered, a small one sooner", async () => {
      const small = outcomeOf(upload(100 * 1024));
      const large = outcomeOf(upload(MAX_ATTACHMENT_SIZE));
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(small.outcome).toBeInstanceOf(OfflineError);
      expect(large.outcome).toBe("waiting");
      await vi.advanceTimersByTimeAsync(9 * MINUTE);
      expect(large.outcome).toBeInstanceOf(OfflineError);
      expect(deviceChanges.inProgress()).toBe(0);
    });

    it("still lets the caller cancel, which is not reported as a lost connection", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_path: string, { signal }: RequestInit) =>
            new Promise<Response>((_, reject) => {
              signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
            })
        )
      );
      const caller = new AbortController();
      const write = outcomeOf(api.put("/api/x", {}, { signal: caller.signal }));
      caller.abort();
      await vi.advanceTimersByTimeAsync(0);
      expect(write.outcome).toMatchObject({ name: "AbortError" });
    });
  });
});
