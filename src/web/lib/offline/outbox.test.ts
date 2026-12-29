import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IDEMPOTENCY_KEY_HEADER, WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";

import { type OfflineDb, openOfflineDb } from "./idb";
import {
  MAX_SERVER_ERROR_ATTEMPTS,
  Outbox,
  type OutboxDeps,
  queuedCount,
  type Refusal,
} from "./outbox";
import type { WriteRequest } from "./perform-write";

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "network";

interface Sent {
  method: string;
  path: string;
  key: string | null;
  body: unknown;
}

function scriptedFetch(replies: Reply[]) {
  const sent: Sent[] = [];
  const impl = vi.fn((path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    sent.push({
      method: init?.method ?? "GET",
      path,
      key: headers.get(IDEMPOTENCY_KEY_HEADER),
      body: init?.body ? (JSON.parse(init.body as string) as unknown) : undefined,
    });
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    if (reply === "network") return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(
      new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json", ...reply.headers },
      })
    );
  });
  return { impl: impl as unknown as typeof fetch, sent };
}

const write = (n: number): WriteRequest => ({
  method: "PATCH",
  path: `/api/tasks/t${n}`,
  body: { title: `Task ${n}` },
  label: `Rename task ${n}`,
});

const newWrite = (n: number) => ({ request: write(n), key: `k${n}` });

let db: OfflineDb;
let online: boolean;

function makeOutbox(fetchImpl: typeof fetch, overrides: Partial<OutboxDeps> = {}) {
  return new Outbox({
    db,
    userId: "u1",
    isOnline: () => online,
    onDrained: vi.fn(),
    onUnauthorized: vi.fn(),
    onOtherAccount: vi.fn(),
    onStorageFailed: vi.fn(),
    fetch: fetchImpl,
    channel: null,
    lock: (_name, run) => run(),
    ...overrides,
  });
}

async function settle(outbox: Outbox) {
  for (let i = 0; i < 10; i++) {
    await outbox.whenSettled();
    await new Promise((r) => setTimeout(r, 0));
    if (outbox.getStatus().state !== "syncing") return;
  }
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  online = true;
  db = await openOfflineDb("u1");
});

afterEach(() => {
  db.close();
});

describe("Outbox", () => {
  it("replays in the order the writes were made, once each, and refreshes once drained", async () => {
    const { impl, sent } = scriptedFetch([{ status: 200, body: { ok: true } }]);
    online = false;
    const outbox = makeOutbox(impl);
    await outbox.start();
    await outbox.enqueueBatch([newWrite(2)], 20);
    await outbox.enqueueBatch([newWrite(1)], 10);
    await outbox.enqueueBatch([newWrite(3)], 30);
    expect(outbox.getStatus().pending).toBe(3);
    expect(sent).toHaveLength(0);

    online = true;
    outbox.setOnline(true);
    await settle(outbox);

    expect(sent.map((s) => s.path)).toEqual(["/api/tasks/t1", "/api/tasks/t2", "/api/tasks/t3"]);
    expect(sent.map((s) => s.key)).toEqual(["k1", "k2", "k3"]);
    expect(sent[0].body).toEqual({ title: "Task 1" });
    expect(outbox.getStatus()).toMatchObject({ pending: 0, state: "idle" });
    expect(await outbox.list()).toEqual([]);
    expect((outbox as unknown as { deps: OutboxDeps }).deps.onDrained).toHaveBeenCalledOnce();
  });

  it("keeps a write whose response never came and resends it with the same key", async () => {
    const { impl, sent } = scriptedFetch(["network", { status: 200, body: {} }]);
    const outbox = makeOutbox(impl);
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await settle(outbox);

    expect(outbox.getStatus()).toMatchObject({ state: "waiting", pending: 1 });
    expect(outbox.getStatus().nextRetryAt).not.toBeNull();

    outbox.setOnline(true);
    await settle(outbox);
    expect(sent.map((s) => s.key)).toEqual(["k1", "k1"]);
    expect(outbox.getStatus().pending).toBe(0);
  });

  it("drops a refused write, reports it, and carries on with the next", async () => {
    const { impl, sent } = scriptedFetch([
      { status: 404, body: { error: "Task not found" } },
      { status: 200, body: {} },
    ]);
    const outbox = makeOutbox(impl);
    const refusals: Refusal[] = [];
    outbox.subscribeRefusals((r) => refusals.push(r));
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await outbox.enqueueBatch([newWrite(2)], 2);
    await settle(outbox);

    expect(sent).toHaveLength(2);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ status: 404, message: "Task not found" });
    expect(refusals[0].write.label).toBe("Rename task 1");
    expect(outbox.getStatus().pending).toBe(0);
  });

  it("treats a create whose id already exists as applied, without a refusal", async () => {
    const { impl } = scriptedFetch([
      { status: 409, body: { error: "exists", code: WRITE_ERROR_CODES.idConflict } },
    ]);
    const outbox = makeOutbox(impl);
    const refusals: Refusal[] = [];
    outbox.subscribeRefusals((r) => refusals.push(r));
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await settle(outbox);

    expect(refusals).toEqual([]);
    expect(outbox.getStatus().pending).toBe(0);
  });

  it("stops on 401, keeps the queue, and asks for sign-in", async () => {
    const { impl, sent } = scriptedFetch([{ status: 401, body: { error: "Unauthorized" } }]);
    const onUnauthorized = vi.fn();
    const outbox = makeOutbox(impl, { onUnauthorized });
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await outbox.enqueueBatch([newWrite(2)], 2);
    await settle(outbox);

    expect(sent).toHaveLength(1);
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(outbox.getStatus()).toMatchObject({
      state: "blocked",
      blockedReason: "auth",
      pending: 2,
    });

    outbox.kick();
    await settle(outbox);
    expect(sent).toHaveLength(1);
  });

  it("waits out a 429 for its Retry-After", async () => {
    const { impl } = scriptedFetch([
      { status: 429, body: { error: "Too many requests" }, headers: { "Retry-After": "7" } },
    ]);
    const now = 1_000_000;
    const outbox = makeOutbox(impl, { now: () => now });
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await settle(outbox);

    expect(outbox.getStatus()).toMatchObject({
      state: "waiting",
      nextRetryAt: now + 7_000,
      pending: 1,
    });
    outbox.stop();
  });

  it("retries a request still running elsewhere (idempotency in progress) instead of refusing it", async () => {
    const { impl } = scriptedFetch([
      { status: 409, body: { error: "busy", code: WRITE_ERROR_CODES.idempotencyInProgress } },
    ]);
    const refusals: Refusal[] = [];
    const outbox = makeOutbox(impl);
    outbox.subscribeRefusals((r) => refusals.push(r));
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await settle(outbox);

    expect(refusals).toEqual([]);
    expect(outbox.getStatus()).toMatchObject({ state: "waiting", pending: 1 });
    outbox.stop();
  });

  it("marks a write stuck after repeated server errors, survives a reload, and can be retried or discarded", async () => {
    const { impl, sent } = scriptedFetch([
      { status: 500, body: { error: "Internal Server Error" } },
    ]);
    const outbox = makeOutbox(impl);
    await outbox.start();
    await outbox.enqueueBatch([newWrite(1)], 1);
    await outbox.enqueueBatch([newWrite(2)], 2);
    for (let i = 0; i < MAX_SERVER_ERROR_ATTEMPTS; i++) {
      outbox.setOnline(true);
      await settle(outbox);
    }
    expect(sent).toHaveLength(MAX_SERVER_ERROR_ATTEMPTS);
    expect(sent.every((s) => s.path === "/api/tasks/t1")).toBe(true);
    expect(outbox.getStatus()).toMatchObject({
      state: "blocked",
      blockedReason: "stuck",
      pending: 2,
    });
    outbox.stop();

    const reloaded = makeOutbox(impl);
    await reloaded.start();
    expect(reloaded.getStatus()).toMatchObject({ state: "blocked", blockedReason: "stuck" });
    const [stuck] = await reloaded.list();
    expect(stuck.stuck).toBe(true);

    const ok = scriptedFetch([{ status: 200, body: {} }]);
    const fixed = makeOutbox(ok.impl);
    await fixed.start();
    const [first] = await fixed.list();
    await fixed.discard(first.id!);
    await settle(fixed);
    expect(ok.sent.map((s) => s.path)).toEqual(["/api/tasks/t2"]);
    expect(fixed.getStatus()).toMatchObject({ state: "idle", pending: 0 });
  });

  it("keeps queued writes across a reload and sends them on start", async () => {
    online = false;
    const first = makeOutbox(scriptedFetch([{ status: 200 }]).impl);
    await first.start();
    await first.enqueueBatch([newWrite(1)], 1);
    first.stop();

    online = true;
    const { impl, sent } = scriptedFetch([{ status: 204 }]);
    const second = makeOutbox(impl);
    await second.start();
    await settle(second);
    expect(sent.map((s) => s.key)).toEqual(["k1"]);
    expect(second.getStatus().pending).toBe(0);
  });

  it("is a read barrier only while draining", async () => {
    let release: (value: Response) => void = () => undefined;
    const impl = vi.fn(
      () => new Promise<Response>((resolve) => (release = resolve))
    ) as unknown as typeof fetch;
    const outbox = makeOutbox(impl);
    await outbox.start();
    await expect(outbox.whenSettled()).resolves.toBeUndefined();

    await outbox.enqueueBatch([newWrite(1)], 1);
    let settled = false;
    void outbox.whenSettled().then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);

    release(new Response(null, { status: 204 }));
    await settle(outbox);
    expect(settled).toBe(true);
  });

  it("sends each write once when two tabs drain the same queue", async () => {
    const { impl, sent } = scriptedFetch([{ status: 200, body: {} }]);
    let chain = Promise.resolve();
    const sharedLock = (_name: string, run: () => Promise<void>) => {
      const next = chain.then(run);
      chain = next.catch(() => undefined);
      return next;
    };
    const tabA = makeOutbox(impl, { lock: sharedLock });
    const tabB = makeOutbox(impl, { lock: sharedLock });
    await tabA.start();
    await tabB.start();
    await tabA.enqueueBatch([newWrite(1)], 1);
    await tabB.enqueueBatch([newWrite(2)], 2);
    await tabA.enqueueBatch([newWrite(3)], 3);
    tabA.kick();
    tabB.kick();
    await settle(tabA);
    await settle(tabB);

    expect(sent.map((s) => s.key).sort()).toEqual(["k1", "k2", "k3"]);
  });
});

function heldFetch() {
  const held = new Map<string, (reply: Response) => void>();
  const sent: string[] = [];
  const impl = vi.fn(
    (path: string) =>
      new Promise<Response>((resolve) => {
        sent.push(path);
        held.set(path, resolve);
      })
  ) as unknown as typeof fetch;
  const reply = async (path: string, status = 200, body: unknown = { path }) => {
    held.get(path)!(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );
    held.delete(path);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { impl, sent, reply };
}

describe("Outbox.send (writes made online)", () => {
  it("holds a write made while an earlier one is in flight until that one is answered", async () => {
    const { impl, sent, reply } = heldFetch();
    const outbox = makeOutbox(impl);
    await outbox.start();

    const [create] = await outbox.send([newWrite(1)], 1);
    expect(outbox.canSendNow()).toBe(true);
    const [edit] = await outbox.send([newWrite(2)], 2);
    await vi.waitFor(() => expect(sent).toEqual(["/api/tasks/t1"]));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toEqual(["/api/tasks/t1"]);

    await reply("/api/tasks/t1");
    await expect(create).resolves.toMatchObject({ kind: "ok", data: { path: "/api/tasks/t1" } });
    await vi.waitFor(() => expect(sent).toEqual(["/api/tasks/t1", "/api/tasks/t2"]));
    await reply("/api/tasks/t2");
    await expect(edit).resolves.toMatchObject({ kind: "ok", data: { path: "/api/tasks/t2" } });

    await settle(outbox);
    expect(outbox.getStatus()).toMatchObject({ pending: 0, sending: 0, state: "idle" });
    expect((outbox as unknown as { deps: OutboxDeps }).deps.onDrained).not.toHaveBeenCalled();
  });

  it("doesn't count writes being sent online as queued for the person", async () => {
    const { impl, reply } = heldFetch();
    const outbox = makeOutbox(impl);
    await outbox.start();
    void outbox.send([newWrite(1)], 1);
    await vi.waitFor(() => expect(outbox.getStatus()).toMatchObject({ pending: 1, sending: 1 }));
    expect(queuedCount(outbox.getStatus())).toBe(0);
    await reply("/api/tasks/t1");
    await settle(outbox);
  });

  it("never shows an online write as queued, at any status change while it is sent and settled", async () => {
    const { impl } = scriptedFetch([{ status: 200, body: {} }]);
    const outbox = makeOutbox(impl);
    await outbox.start();
    const seen: number[] = [];
    outbox.subscribe(() => seen.push(queuedCount(outbox.getStatus())));

    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toMatchObject({ kind: "ok" });
    await settle(outbox);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((n) => n > 0)).toEqual([]);
  });

  it("sends a bulk action's writes together, and a later write only after all of them", async () => {
    const { impl, sent, reply } = heldFetch();
    const outbox = makeOutbox(impl);
    await outbox.start();

    const bulk = await outbox.send([newWrite(1), newWrite(2), newWrite(3)], 1);
    const [later] = await outbox.send([newWrite(4)], 2);
    await vi.waitFor(() =>
      expect([...sent].sort()).toEqual(["/api/tasks/t1", "/api/tasks/t2", "/api/tasks/t3"])
    );
    const stored = await outbox.list();
    expect(new Set(stored.slice(0, 3).map((w) => w.batch)).size).toBe(1);
    expect(stored[0].batch).toBeDefined();
    expect(stored[3].batch).toBeUndefined();

    await reply("/api/tasks/t2");
    await reply("/api/tasks/t3");
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).not.toContain("/api/tasks/t4");
    await reply("/api/tasks/t1");
    await vi.waitFor(() => expect(sent).toContain("/api/tasks/t4"));
    await reply("/api/tasks/t4");

    expect((await Promise.all(bulk)).map((a) => a.kind)).toEqual(["ok", "ok", "ok"]);
    await expect(later).resolves.toMatchObject({ kind: "ok" });
    await settle(outbox);
  });

  it("answers `queued` when the connection drops, keeping the write under its key", async () => {
    const { impl, sent } = scriptedFetch(["network", { status: 200, body: {} }]);
    const outbox = makeOutbox(impl);
    await outbox.start();

    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toEqual({ kind: "queued" });
    expect(outbox.getStatus()).toMatchObject({ pending: 1, sending: 0, state: "waiting" });
    expect(queuedCount(outbox.getStatus())).toBe(1);
    expect(outbox.canSendNow()).toBe(false);

    outbox.setOnline(true);
    await settle(outbox);
    expect(sent.map((s) => s.key)).toEqual(["k1", "k1"]);
    expect(outbox.getStatus().pending).toBe(0);
  });

  it("hands a refusal or server error to the caller, not to sync notices or the stuck state", async () => {
    const { impl } = scriptedFetch([
      { status: 404, body: { error: "Task not found", code: "not_found" } },
      { status: 500, body: { error: "Boom" } },
    ]);
    const outbox = makeOutbox(impl);
    const refusals: Refusal[] = [];
    outbox.subscribeRefusals((r) => refusals.push(r));
    await outbox.start();

    const [refused] = await outbox.send([newWrite(1)], 1);
    const [failed] = await outbox.send([newWrite(2)], 2);
    await expect(refused).resolves.toMatchObject({
      kind: "refused",
      status: 404,
      code: "not_found",
    });
    await expect(failed).resolves.toMatchObject({
      kind: "server-error",
      status: 500,
      message: "Boom",
    });
    await settle(outbox);

    expect(refusals).toEqual([]);
    expect(await outbox.list()).toEqual([]);
    expect(outbox.getStatus()).toMatchObject({ pending: 0, state: "idle", blockedReason: null });
  });

  it("answers a 401 to the caller and asks for sign-in without blocking an empty queue", async () => {
    const { impl } = scriptedFetch([{ status: 401, body: { error: "Unauthorized" } }]);
    const onUnauthorized = vi.fn();
    const outbox = makeOutbox(impl, { onUnauthorized });
    await outbox.start();

    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toMatchObject({ kind: "unauthorized" });
    await settle(outbox);
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(outbox.getStatus()).toMatchObject({ pending: 0, state: "idle" });
  });

  it("can't send now behind a backlog or a blocked queue, only behind writes being sent", async () => {
    const { impl } = scriptedFetch([{ status: 500, body: {} }]);
    online = false;
    const outbox = makeOutbox(impl);
    await outbox.start();
    expect(outbox.canSendNow()).toBe(false);

    online = true;
    outbox.setOnline(true);
    expect(outbox.canSendNow()).toBe(true);
    await outbox.enqueueBatch([newWrite(1)], 1);
    expect(outbox.canSendNow()).toBe(false);
  });

  it("stops holding the caller when the server doesn't answer in time, and still reports the outcome later", async () => {
    const { impl, sent, reply } = heldFetch();
    const outbox = makeOutbox(impl, { answerDeadlineMs: 50 });
    const refusals: Refusal[] = [];
    outbox.subscribeRefusals((r) => refusals.push(r));
    await outbox.start();

    const [stalled] = await outbox.send([newWrite(1)], 1);
    await expect(stalled).resolves.toEqual({ kind: "queued" });
    expect(queuedCount(outbox.getStatus())).toBe(1);
    expect(outbox.canSendNow()).toBe(false);

    await vi.waitFor(() => expect(sent).toEqual(["/api/tasks/t1"]));
    await reply("/api/tasks/t1", 404, { error: "Task not found" });
    await settle(outbox);
    expect(refusals.map((r) => r.status)).toEqual([404]);
    expect(outbox.getStatus()).toMatchObject({ pending: 0, sending: 0 });
  });

  it("answers callers `queued` when stopped mid-send (sign-out, account switch)", async () => {
    const { impl } = heldFetch();
    const outbox = makeOutbox(impl);
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await vi.waitFor(() => expect(impl).toHaveBeenCalled());
    outbox.stop();
    await expect(answer).resolves.toEqual({ kind: "queued" });
  });
});

const allWrites = async () => {
  const reader = await openOfflineDb("u1");
  const rows = await reader.getAll<{ key: string }>("outbox");
  reader.close();
  return rows.map(({ key }) => key);
};

describe("stopping while a write is being sent", () => {
  const unhandled = vi.fn();

  beforeEach(() => {
    unhandled.mockReset();
    process.on("unhandledRejection", unhandled);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    process.off("unhandledRejection", unhandled);
    vi.useRealTimers();
  });

  const later = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };

  function stoppable() {
    let answer!: (reply: Response | Error) => void;
    const keys: (string | null)[] = [];
    const impl = ((_path: string, init?: RequestInit) => {
      keys.push(new Headers(init?.headers).get(IDEMPOTENCY_KEY_HEADER));
      return new Promise<Response>((resolve, reject) => {
        answer = (reply) => (reply instanceof Error ? reject(reply) : resolve(reply));
      });
    }) as typeof fetch;
    return { impl, keys, answer: (reply: Response | Error) => answer(reply) };
  }

  const replies: [string, () => Response | Error][] = [
    ["accepted", () => Response.json({})],
    ["refused", () => Response.json({ error: "Gone" }, { status: 404 })],
    ["unauthorized", () => Response.json({ error: "Unauthorized" }, { status: 401 })],
    ["rate limited", () => Response.json({ error: "Slow down" }, { status: 429 })],
    ["failed on the server", () => Response.json({ error: "Broken" }, { status: 500 })],
    ["unanswered", () => new TypeError("Failed to fetch")],
    [
      "sent under another account's session",
      () => Response.json({ code: WRITE_ERROR_CODES.accountMismatch }, { status: 409 }),
    ],
  ];

  describe.each(["awaited", "replayed"])("a write that is %s", (kind) => {
    it.each(replies)(
      "leaves nothing running and the write stored when it turns out %s",
      async (_name, reply) => {
        const { impl, keys, answer } = stoppable();
        const onUnauthorized = vi.fn();
        const onDrained = vi.fn();
        const outbox = makeOutbox(impl, { onUnauthorized, onDrained });
        await outbox.start();
        const answers =
          kind === "awaited"
            ? await outbox.send([newWrite(1)], 1)
            : await outbox.enqueueBatch([newWrite(1)], 1).then(() => []);
        outbox.kick();
        await later();
        expect(keys).toEqual(["k1"]);

        outbox.stop();
        db.close();
        expect(vi.getTimerCount()).toBe(0);
        answer(reply());
        await later();

        expect(vi.getTimerCount()).toBe(0);
        expect(unhandled).not.toHaveBeenCalled();
        expect(onUnauthorized).not.toHaveBeenCalled();
        expect(onDrained).not.toHaveBeenCalled();
        expect(await Promise.all(answers)).toEqual(answers.map(() => ({ kind: "queued" })));
        expect(await allWrites()).toEqual(["k1"]);
      }
    );
  });

  it("aborts the request, so no send outlives the account", async () => {
    let signal: AbortSignal | null | undefined;
    const outbox = makeOutbox(((_path: string, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => undefined);
    }) as typeof fetch);
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await later();
    expect(signal?.aborted).toBe(false);
    outbox.stop();
    await expect(answer).resolves.toEqual({ kind: "queued" });
    expect(signal?.aborted).toBe(true);
  });

  it("answers `queued`, not the late reply, when stopped while the reply is being recorded", async () => {
    let stop = () => undefined as void;
    const removing: OfflineDb = {
      ...db,
      delete: async (store, key) => {
        await db.delete(store, key);
        stop();
      },
    };
    const outbox = makeOutbox(scriptedFetch([{ status: 200, body: { id: "t1" } }]).impl, {
      db: removing,
    });
    stop = () => outbox.stop();
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toEqual({ kind: "queued" });
    expect(await allWrites()).toEqual([]);
  });

  it("schedules no retry when stopped while a rate-limited write is being recorded", async () => {
    let stop = () => undefined as void;
    const removing: OfflineDb = {
      ...db,
      delete: async (store, key) => {
        await db.delete(store, key);
        stop();
      },
    };
    const outbox = makeOutbox(scriptedFetch([{ status: 429, body: {} }]).impl, { db: removing });
    stop = () => outbox.stop();
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toEqual({ kind: "queued" });
    await later();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("doesn't leave a caller waiting when the write can't be removed after its reply", async () => {
    const failing: OfflineDb = { ...db, delete: () => Promise.reject(new Error("disk error")) };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const outbox = makeOutbox(scriptedFetch([{ status: 200, body: {} }]).impl, { db: failing });
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toEqual({ kind: "queued" });
    await later();
    expect(unhandled).not.toHaveBeenCalled();
    outbox.stop();
    vi.mocked(console.error).mockRestore();
  });
});

describe("starting the queue", () => {
  it.each(["count", "getAll"] as const)(
    "fails to start when %s fails, sending nothing",
    async (step) => {
      const before = makeOutbox(scriptedFetch([{ status: 200 }]).impl);
      await before.enqueueBatch([newWrite(1)], 1);
      before.stop();
      const broken: OfflineDb = { ...db, [step]: () => Promise.reject(new Error("disk error")) };
      const { impl, sent } = scriptedFetch([{ status: 200, body: {} }]);
      const outbox = makeOutbox(impl, { db: broken });

      await expect(outbox.start()).rejects.toThrow("disk error");
      await settle(outbox);
      expect(sent).toEqual([]);
      outbox.stop();
    }
  );

  it("runs without the channel to other tabs when it can't be opened", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new Error("channel failed");
        }
      }
    );
    const { impl } = scriptedFetch([{ status: 200, body: {} }]);
    const outbox = makeOutbox(impl, { channel: undefined });
    vi.unstubAllGlobals();
    await outbox.start();
    const [answer] = await outbox.send([newWrite(1)], 1);
    await expect(answer).resolves.toMatchObject({ kind: "ok" });
    vi.mocked(console.warn).mockRestore();
  });
});
