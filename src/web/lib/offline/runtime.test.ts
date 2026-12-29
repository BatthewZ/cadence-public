import { onlineManager, QueryClient } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setOnUnauthorized } from "@/web/lib/api/client";

import type { OfflineDb } from "./idb";

type DbCall = "open" | `${"get" | "delete" | "count" | "getAll"}:${"kv" | "outbox"}`;

interface Intercept {
  call: DbCall;
  before?: () => void;
  after?: () => Promise<void>;
}

const world = vi.hoisted(() => ({
  openDatabases: new Set<object>(),
  openChannels: new Set<object>(),
  runningPrefetches: new Set<object>(),
  pageListeners: new Set<string>(),
  barrier: null as unknown,
  intercepts: [] as unknown[],
  prefetchFailure: null as Error | null,
}));

async function intercepted<T>(call: DbCall, run: () => Promise<T>): Promise<T> {
  const intercept = (world.intercepts as Intercept[]).find((i) => i.call === call);
  intercept?.before?.();
  const result = await run();
  await intercept?.after?.();
  return result;
}

vi.mock("./idb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./idb")>();
  return {
    ...actual,
    openOfflineDb: async (userId: string) => {
      const db = await intercepted("open", async () => {
        const opened = await actual.openOfflineDb(userId);
        world.openDatabases.add(opened);
        return opened;
      });
      const watched: OfflineDb = {
        ...db,
        get: (store, key) => intercepted(`get:${store}`, () => db.get(store, key)),
        delete: (store, key) => intercepted(`delete:${store}`, () => db.delete(store, key)),
        count: (store) => intercepted(`count:${store}`, () => db.count(store)),
        getAll: (store) => intercepted(`getAll:${store}`, () => db.getAll(store)),
        close: () => {
          world.openDatabases.delete(db);
          db.close();
        },
      };
      return watched;
    },
  };
});

vi.mock("./read-barrier", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./read-barrier")>();
  return {
    ...actual,
    setReadBarrier: (next: Parameters<typeof actual.setReadBarrier>[0]) => {
      world.barrier = next;
      actual.setReadBarrier(next);
    },
  };
});

vi.mock("./prefetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./prefetch")>();
  return {
    ...actual,
    startOfflinePrefetch: (deps: Parameters<typeof actual.startOfflinePrefetch>[0]) => {
      if (world.prefetchFailure) throw world.prefetchFailure;
      const stop = actual.startOfflinePrefetch(deps);
      world.runningPrefetches.add(deps);
      return () => {
        world.runningPrefetches.delete(deps);
        stop();
      };
    },
  };
});

class TrackedChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor() {
    world.openChannels.add(this);
  }
  postMessage() {}
  close() {
    world.openChannels.delete(this);
  }
}

const idb = await vi.importActual<typeof import("./idb")>("./idb");
const {
  activeOutbox,
  endOtherAccount,
  isRuntimeReady,
  pendingWriteCount,
  startOfflineRuntime,
  stopOfflineRuntime,
  wipeOfflineData,
} = await import("./runtime");
const { accountInUse } = await import("./account");
const { sendWrite } = await import("./send-write");

const tasksKey = ["projects", "p1", "tasks"];
const rename = {
  method: "PATCH" as const,
  path: "/api/tasks/t1",
  body: { title: "u1-secret" },
  label: "Rename task",
};

let queryClient: QueryClient;
let fetchMock: ReturnType<typeof vi.fn<(path: string) => Promise<Response>>>;

function trackPageListeners(target: Window | Document) {
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  const name = (type: string) => `${type} listener`;
  const tracked = ["visibilitychange", "pagehide"];
  vi.spyOn(target, "addEventListener").mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject) => {
      if (tracked.includes(type)) world.pageListeners.add(name(type));
      add(type, listener);
    }
  );
  vi.spyOn(target, "removeEventListener").mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject) => {
      if (tracked.includes(type)) world.pageListeners.delete(name(type));
      remove(type, listener);
    }
  );
}

function stillRunning(): string[] {
  return [
    ...(world.openDatabases.size > 0 ? ["database"] : []),
    ...(queryClient.getQueryCache().hasListeners() ? ["query cache subscription"] : []),
    ...(queryClient.getMutationCache().hasListeners() ? ["mutation cache subscription"] : []),
    ...world.pageListeners,
    ...(world.openChannels.size > 0 ? ["channel"] : []),
    ...(onlineManager.hasListeners() ? ["connection subscription"] : []),
    ...(world.barrier ? ["read barrier"] : []),
    ...(world.runningPrefetches.size > 0 ? ["prefetch"] : []),
    ...(activeOutbox() ? ["active queue"] : []),
  ];
}

const EVERYTHING = [
  "database",
  "query cache subscription",
  "visibilitychange listener",
  "pagehide listener",
  "channel",
  "connection subscription",
  "read barrier",
  "prefetch",
  "active queue",
];

const settle = () => new Promise((r) => setTimeout(r, 30));

function hold(call: DbCall, skip = 0) {
  let reached!: () => void;
  let release!: () => void;
  const isReached = new Promise<void>((r) => (reached = r));
  const isReleased = new Promise<void>((r) => (release = r));
  let calls = 0;
  const after = async () => {
    if (calls++ !== skip) return;
    reached();
    await isReleased;
  };
  world.intercepts = [{ call, after } satisfies Intercept];
  return { isReached, release };
}

function failAt(...calls: DbCall[]) {
  world.intercepts = calls.map((call): Intercept => ({
    call,
    before: () => {
      throw new Error(`${call} failed`);
    },
  }));
}

async function savedOnDevice(userId: string): Promise<string> {
  await settle();
  const db = await idb.openOfflineDb(userId);
  const saved = await db.get(idb.KV_STORE, "query-cache");
  const writes = await db.getAll(idb.OUTBOX_STORE);
  db.close();
  return JSON.stringify([saved ?? null, writes]);
}

async function useAccount(userId: string) {
  queryClient.setQueryData(tasksKey, { tasks: [{ id: `${userId}-secret` }] });
  window.dispatchEvent(new Event("pagehide"));
  await settle();
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  world.openDatabases.clear();
  world.openChannels.clear();
  world.runningPrefetches.clear();
  world.pageListeners.clear();
  world.intercepts = [];
  world.prefetchFailure = null;
  trackPageListeners(window);
  trackPageListeners(document);
  vi.stubGlobal("BroadcastChannel", TrackedChannel);
  fetchMock = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  onlineManager.setOnline(true);
  queryClient = new QueryClient();
});

afterEach(() => {
  stopOfflineRuntime();
  setOnUnauthorized(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("a running account", () => {
  it("holds every tracked resource until it stops, then none", async () => {
    await startOfflineRuntime("u1", queryClient);
    expect(stillRunning()).toEqual(EVERYTHING);

    stopOfflineRuntime();
    expect(stillRunning()).toEqual([]);
  });

  it("stops the remaining steps when one stop throws", async () => {
    await startOfflineRuntime("u1", queryClient);
    vi.spyOn(TrackedChannel.prototype, "close").mockImplementationOnce(() => {
      throw new Error("close failed");
    });

    stopOfflineRuntime();
    expect(stillRunning()).toEqual(["channel"]);
  });

  it("saves its cache when it stops, and restores it on the next start", async () => {
    await startOfflineRuntime("u1", queryClient);
    queryClient.setQueryData(tasksKey, { tasks: [{ id: "u1-secret" }] });
    stopOfflineRuntime();
    expect(await savedOnDevice("u1")).toContain("u1-secret");

    queryClient.clear();
    await startOfflineRuntime("u1", queryClient);
    expect(queryClient.getQueryData(tasksKey)).toEqual({ tasks: [{ id: "u1-secret" }] });
  });
});

type Failure = [step: string, arrange: () => void];

const failures: Failure[] = [
  [
    "subscribing to the query cache",
    () =>
      vi.spyOn(queryClient.getQueryCache(), "subscribe").mockImplementationOnce(() => {
        throw new Error("subscribe failed");
      }),
  ],
  ["opening the database", () => failAt("open")],
  ["counting the queue", () => failAt("count:outbox")],
  ["listing the queue", () => failAt("getAll:outbox")],
  [
    "starting the background refresh",
    () => {
      world.prefetchFailure = new Error("prefetch failed");
    },
  ],
];

const stored = { ...rename, path: "/api/tasks/stored", label: "Stored earlier" };
const newer = { ...rename, path: "/api/tasks/newer", label: "Made after start-up" };

async function storeWriteInEarlierSession() {
  await startOfflineRuntime("u1", queryClient);
  onlineManager.setOnline(false);
  await sendWrite(stored);
  stopOfflineRuntime();
  await settle();
}

const answerEveryRequest = () =>
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ ok: true })));

const sentPaths = () => fetchMock.mock.calls.map(([path]) => path);

describe.each(failures)("start-up failing at %s", (_step, arrange) => {
  it("opens the app with nothing running, and doesn't report the stored write as absent", async () => {
    await storeWriteInEarlierSession();
    arrange();
    await startOfflineRuntime("u1", queryClient);
    expect(isRuntimeReady("u1")).toBe(true);
    expect(stillRunning()).toEqual(["read barrier"]);
    expect(pendingWriteCount()).toBeNull();
  });
});

describe("a browser without IndexedDB", () => {
  it("sends writes directly", async () => {
    vi.stubGlobal("indexedDB", undefined);
    failAt("open");
    answerEveryRequest();
    await startOfflineRuntime("u1", queryClient);

    await expect(sendWrite(rename)).resolves.toEqual({ status: "sent", data: { ok: true } });
  });
});

describe("while start-up is still running", () => {
  it("doesn't report zero stored writes, and holds a new write until the queue is open", async () => {
    await storeWriteInEarlierSession();
    onlineManager.setOnline(true);
    answerEveryRequest();
    const opening = hold("open");
    const starting = startOfflineRuntime("u1", queryClient);
    await opening.isReached;
    expect(pendingWriteCount()).toBeNull();

    const write = sendWrite(newer);
    await settle();
    expect(sentPaths()).toEqual([]);
    opening.release();
    await Promise.all([starting, write]);
    await vi.waitFor(() => expect(sentPaths()).toEqual([stored.path, newer.path]));
  });
});

describe("the account requests are made for", () => {
  it("is the running one, also when its start-up fails, and none once stopped", async () => {
    failAt("open");
    await startOfflineRuntime("u1", queryClient);
    expect(accountInUse()).toBe("u1");
    await startOfflineRuntime("u2", queryClient);
    expect(accountInUse()).toBe("u2");
    stopOfflineRuntime();
    expect(accountInUse()).toBeNull();
  });

  it("stops when someone else turns out to be signed in, and only then", async () => {
    await startOfflineRuntime("u1", queryClient);
    endOtherAccount("u1");
    expect(accountInUse()).toBe("u1");
    endOtherAccount("u2");
    expect(accountInUse()).toBeNull();
    expect(stillRunning()).toEqual([]);
  });
});

const interruptions: [step: string, call: DbCall][] = [
  ["opening the database", "open"],
  ["reading the saved cache", "get:kv"],
  ["counting the queue", "count:outbox"],
  ["listing the queue", "getAll:outbox"],
];

describe.each(interruptions)("start-up interrupted while %s", (_step, call) => {
  beforeEach(async () => {
    await startOfflineRuntime("u1", queryClient);
    await useAccount("u1");
    stopOfflineRuntime();
    await settle();
    queryClient.clear();
  });

  it("an account switch leaves only the new account running, and neither database mixed", async () => {
    const step = hold(call);
    const first = startOfflineRuntime("u1", queryClient);
    await step.isReached;

    await startOfflineRuntime("u2", queryClient);
    const u2Queue = activeOutbox();
    step.release();
    await first;

    expect(queryClient.getQueryData(tasksKey)).toBeUndefined();
    expect(activeOutbox()).toBe(u2Queue);
    expect(world.openDatabases.size).toBe(1);
    expect(world.openChannels.size).toBe(1);
    expect(world.runningPrefetches.size).toBe(1);
    expect(stillRunning()).toEqual(EVERYTHING);

    await useAccount("u2");
    stopOfflineRuntime();
    expect(stillRunning()).toEqual([]);
    expect(await savedOnDevice("u1")).not.toContain("u2-secret");
    expect(await savedOnDevice("u2")).not.toContain("u1-secret");
  });

  it("a sign-out leaves nothing running and nothing on the device", async () => {
    const step = hold(call);
    const first = startOfflineRuntime("u1", queryClient);
    await step.isReached;

    const wiped = wipeOfflineData("u1");
    if (call !== "open") expect(stillRunning()).toEqual([]);
    step.release();
    await Promise.all([first, wiped]);

    expect(stillRunning()).toEqual([]);
    expect(await savedOnDevice("u1")).toBe("[null,[]]");
  });
});

describe("an account that has stopped", () => {
  it("leaves nothing in memory for a different account that starts later", async () => {
    await startOfflineRuntime("u1", queryClient);
    await useAccount("u1");
    stopOfflineRuntime();

    await startOfflineRuntime("u2", queryClient);
    expect(queryClient.getQueryData(tasksKey)).toBeUndefined();
  });

  it("doesn't send its queued writes under the next account's session", async () => {
    await startOfflineRuntime("u1", queryClient);
    onlineManager.setOnline(false);
    await sendWrite(rename);
    stopOfflineRuntime();
    onlineManager.setOnline(true);

    const drainReadsQueue = hold("getAll:outbox", 1);
    await startOfflineRuntime("u1", queryClient);
    await drainReadsQueue.isReached;
    await startOfflineRuntime("u2", queryClient);
    drainReadsQueue.release();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    stopOfflineRuntime();
    expect(await savedOnDevice("u1")).toContain("u1-secret");
  });

  it("doesn't sign the next account out when a late reply says its own session ended", async () => {
    const signedOut = vi.fn();
    setOnUnauthorized(signedOut);
    let reply!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (reply = r)));
    await startOfflineRuntime("u1", queryClient);
    const write = sendWrite(rename);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await startOfflineRuntime("u2", queryClient);
    reply(Response.json({ error: "Unauthorized" }, { status: 401 }));
    await expect(write).resolves.toEqual({ status: "queued" });
    await settle();

    expect(signedOut).not.toHaveBeenCalled();
  });
});
