import { QueryClient } from "@tanstack/react-query";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KV_STORE, type OfflineDb, openOfflineDb } from "./idb";
import {
  mergeSavedCache,
  OFFLINE_CACHE_MAX_AGE_MS,
  restoreQueryCache,
  saveQueryCacheChanges,
} from "./query-persister";

const tasksKey = (projectId: string) => ["projects", projectId, "tasks"];

const saved = () => new Promise((r) => setTimeout(r, 30));

async function openTab() {
  const db = await openOfflineDb("u1");
  const client = new QueryClient();
  await restoreQueryCache(client, db, () => true);
  const stop = saveQueryCacheChanges(client, db);
  return { db, client, stop };
}

let connections: OfflineDb[] = [];

beforeEach(() => {
  for (const db of connections) db.close();
  connections = [];
  globalThis.indexedDB = new IDBFactory();
});

async function reload() {
  const tab = await openTab();
  connections.push(tab.db);
  return tab.client;
}

describe("the saved cache across tabs", () => {
  it("keeps every tab's projects for offline use, whichever tab saves last", async () => {
    const a = await openTab();
    const b = await openTab();
    connections.push(a.db, b.db);

    a.client.setQueryData(tasksKey("pA"), { tasks: [{ id: "a1" }] });
    a.stop();
    await saved();
    b.client.setQueryData(tasksKey("pB"), { tasks: [{ id: "b1" }] });
    b.stop();
    await saved();

    const restored = await reload();
    expect(restored.getQueryData(tasksKey("pA"))).toEqual({ tasks: [{ id: "a1" }] });
    expect(restored.getQueryData(tasksKey("pB"))).toEqual({ tasks: [{ id: "b1" }] });
  });

  it("keeps the copy that changed last, by an edit too, whichever tab saves last", async () => {
    const a = await openTab();
    const b = await openTab();
    connections.push(a.db, b.db);
    const rows = (title: string) => ({ tasks: [{ id: "t1", title }] });

    b.client.setQueryData(tasksKey("p1"), rows("Loaded later"), { updatedAt: 2_000 });
    await saved();
    a.client.setQueryData(tasksKey("p1"), rows("Edited last"), { updatedAt: 1_000 });
    a.stop();
    await saved();
    b.stop();
    await saved();

    const restored = await reload();
    expect(restored.getQueryData(tasksKey("p1"))).toEqual(rows("Edited last"));
    expect(restored.getQueryState(tasksKey("p1"))?.dataUpdatedAt).toBe(1_000);
  });
});

describe("stopping", () => {
  it("saves the last change as it was, whatever the cache holds next", async () => {
    const { db, client, stop } = await openTab();
    connections.push(db);
    client.setQueryData(tasksKey("p1"), { tasks: [{ id: "first" }] });
    client.setQueryData(tasksKey("p1"), { tasks: [{ id: "last" }] });
    stop();
    client.clear();
    client.setQueryData(tasksKey("p2"), { tasks: [{ id: "next-account" }] });
    await saved();

    const restored = await reload();
    expect(restored.getQueryData(tasksKey("p1"))).toEqual({ tasks: [{ id: "last" }] });
    expect(restored.getQueryData(tasksKey("p2"))).toBeUndefined();
  });
});

describe("a change followed by a failed refetch", () => {
  it("is saved for offline use, without the error", async () => {
    const { db, client, stop } = await openTab();
    connections.push(db);
    client.setQueryData(tasksKey("p1"), { tasks: [{ id: "t1", title: "Edited" }] });
    await client
      .fetchQuery({
        queryKey: tasksKey("p1"),
        queryFn: () => Promise.reject(new Error("connection dropped")),
        retry: false,
      })
      .catch(() => undefined);
    expect(client.getQueryState(tasksKey("p1"))?.status).toBe("error");
    stop();
    await saved();

    const restored = await reload();
    expect(restored.getQueryState(tasksKey("p1"))).toMatchObject({
      status: "success",
      error: null,
      data: { tasks: [{ id: "t1", title: "Edited" }] },
    });
  });

  it("is not saved when the query never loaded any data", async () => {
    const { db, client, stop } = await openTab();
    connections.push(db);
    client.setQueryData(tasksKey("p1"), { tasks: [] });
    await client
      .fetchQuery({
        queryKey: tasksKey("p2"),
        queryFn: () => Promise.reject(new Error("connection dropped")),
        retry: false,
      })
      .catch(() => undefined);
    stop();
    await saved();

    expect((await reload()).getQueryState(tasksKey("p2"))).toBeUndefined();
  });
});

describe("saveQueryCacheChanges", () => {
  const SAVE_SETTLED_MS = 5_000;
  let queryClient: QueryClient;
  let saves: number;
  let queriesCopied: number;
  let stop: () => void;

  beforeEach(async () => {
    const db = await openOfflineDb("u1");
    connections.push(db);
    vi.useFakeTimers();
    queriesCopied = 0;
    queryClient = new QueryClient({
      defaultOptions: {
        dehydrate: {
          serializeData: (data: unknown) => {
            queriesCopied++;
            return data;
          },
        },
      },
    });
    saves = 0;
    const update = () => {
      saves++;
      return Promise.resolve();
    };
    stop = saveQueryCacheChanges(queryClient, { ...db, update });
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("saves once for many changes to a saved query within a second", async () => {
    for (let i = 0; i < 10; i++) queryClient.setQueryData(tasksKey("p1"), { tasks: [], i });
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(1);
  });

  it("copies each query once per save, however many changes came before it", async () => {
    const TASKS_PER_PROJECT = 500;
    const seedEveryTask = () => {
      for (let i = 0; i < TASKS_PER_PROJECT; i++) {
        queryClient.setQueryData(["tasks", `t${i}`], { task: { id: `t${i}` } });
      }
    };
    seedEveryTask();
    seedEveryTask();
    expect(queriesCopied).toBe(0);
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(1);
    expect(queriesCopied).toBe(TASKS_PER_PROJECT);

    seedEveryTask();
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(2);
    expect(queriesCopied).toBe(2 * TASKS_PER_PROJECT);
  });

  it("saves an unsaved change at once when the page hides, and not again", async () => {
    queryClient.setQueryData(tasksKey("p1"), { tasks: [] });
    window.dispatchEvent(new Event("pagehide"));
    expect(saves).toBe(1);
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(1);
  });

  it("doesn't save when a query that is never saved changes, or is removed", async () => {
    const freshness = ["freshness", "project", "p1"];
    for (let i = 0; i < 10; i++) {
      await queryClient.fetchQuery({ queryKey: freshness, queryFn: () => ({ tasks: i }) });
    }
    queryClient.removeQueries({ queryKey: freshness });
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(0);
  });

  it("doesn't save when a mutation runs without changing a saved query", async () => {
    await queryClient
      .getMutationCache()
      .build(queryClient, { mutationFn: () => Promise.resolve("done") })
      .execute(undefined);
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(0);
  });

  it("saves an unsaved change when it stops, and nothing after", async () => {
    queryClient.setQueryData(tasksKey("p1"), { tasks: [] });
    stop();
    expect(saves).toBe(1);
    queryClient.setQueryData(tasksKey("p1"), { tasks: [{ id: "late" }] });
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(SAVE_SETTLED_MS);
    expect(saves).toBe(1);
  });
});

describe("restoreQueryCache", () => {
  const corrupt = { timestamp: Date.now(), buster: "test", clientState: { queries: [null] } };

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("starts from an empty cache, and drops the saved copy, when it can't be read back", async () => {
    const db = await openOfflineDb("u1");
    connections.push(db);
    await db.put(KV_STORE, corrupt, "query-cache");
    const queryClient = new QueryClient();

    await restoreQueryCache(queryClient, db, () => true);

    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(await db.get(KV_STORE, "query-cache")).toBeUndefined();
  });

  it("starts from an empty cache, and keeps the saved copy, when reading it fails", async () => {
    const db = await openOfflineDb("u1");
    connections.push(db);
    await db.put(KV_STORE, { saved: "earlier" }, "query-cache");
    const unreadable: OfflineDb = { ...db, get: () => Promise.reject(new Error("disk error")) };
    const queryClient = new QueryClient();

    await restoreQueryCache(queryClient, unreadable, () => true);

    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(await db.get(KV_STORE, "query-cache")).toEqual({ saved: "earlier" });
  });
});

function client(
  queries: { key: unknown[]; updatedAt: number; data?: unknown }[],
  buster = "v1"
): PersistedClient {
  return {
    timestamp: 0,
    buster,
    clientState: {
      mutations: [],
      queries: queries.map(({ key, updatedAt, data }) => ({
        queryKey: key,
        queryHash: JSON.stringify(key),
        state: {
          data: data ?? updatedAt,
          dataUpdateCount: 1,
          dataUpdatedAt: updatedAt,
          error: null,
          errorUpdateCount: 0,
          errorUpdatedAt: 0,
          fetchFailureCount: 0,
          fetchFailureReason: null,
          fetchMeta: null,
          isInvalidated: false,
          status: "success",
          fetchStatus: "idle",
        },
      })),
    },
  };
}

const dataByKey = (merged: PersistedClient) =>
  Object.fromEntries(merged.clientState.queries.map((q) => [q.queryHash, q.state.data]));

describe("mergeSavedCache", () => {
  const now = 10 * OFFLINE_CACHE_MAX_AGE_MS;

  it("is this tab's cache when nothing is saved, or the saved copy is from another build or unreadable", () => {
    const incoming = client([{ key: tasksKey("p1"), updatedAt: now }]);
    expect(mergeSavedCache(undefined, incoming, now)).toBe(incoming);
    expect(
      mergeSavedCache(client([{ key: tasksKey("p2"), updatedAt: now }], "v0"), incoming, now)
    ).toBe(incoming);
    expect(mergeSavedCache({ buster: "v1" } as PersistedClient, incoming, now)).toBe(incoming);
  });

  it("keeps the newer copy of each query and the saved-only ones still within the max age", () => {
    const merged = mergeSavedCache(
      client([
        { key: tasksKey("shared"), updatedAt: now - 10, data: "saved, newer" },
        { key: tasksKey("mine-newer"), updatedAt: now - 20, data: "saved, older" },
        { key: tasksKey("other-tab"), updatedAt: now - 1_000, data: "other tab" },
        { key: tasksKey("expired"), updatedAt: now - OFFLINE_CACHE_MAX_AGE_MS, data: "too old" },
      ]),
      client([
        { key: tasksKey("shared"), updatedAt: now - 20, data: "mine, older" },
        { key: tasksKey("mine-newer"), updatedAt: now - 10, data: "mine, newer" },
      ]),
      now
    );
    expect(dataByKey(merged)).toEqual({
      [JSON.stringify(tasksKey("shared"))]: "saved, newer",
      [JSON.stringify(tasksKey("mine-newer"))]: "mine, newer",
      [JSON.stringify(tasksKey("other-tab"))]: "other tab",
    });
  });

  it("never carries forward a saved query outside the offline allowlist", () => {
    const merged = mergeSavedCache(
      client([{ key: ["workspaces", "w1", "search", "secret"], updatedAt: now }]),
      client([]),
      now
    );
    expect(merged.clientState.queries).toEqual([]);
  });
});
