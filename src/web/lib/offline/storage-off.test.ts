import { onlineManager, QueryClient } from "@tanstack/react-query";
import { forceCloseDatabase, IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_HEADER, IDEMPOTENCY_KEY_HEADER } from "@/shared/constants/offline-sync";
import { api } from "@/web/lib/api/client";

import { accountInUse } from "./account";
import { deleteOfflineDb, openOfflineDb, OUTBOX_STORE } from "./idb";
import type { QueuedWrite } from "./perform-write";
import {
  activeOutbox,
  isRuntimeReady,
  isStorageOff,
  pendingWriteCount,
  startOfflineRuntime,
  stopOfflineRuntime,
  wipeOfflineData,
} from "./runtime";
import { sendWrite } from "./send-write";
import { noteSentDirectly, sentDirectlyAt } from "./sent-directly";

type Answer = "works" | "fails" | "never";
type Failing = Partial<Record<"open" | "add" | "getAll" | "delete", Answer>>;

const SENT = { status: "sent", data: { ok: true } };
const NEEDS_CONNECTION = { message: expect.stringMatching(/needs a connection/) as string };
const APP_SHOWN_WITHIN_MS = 5_500;

let storage: IDBFactory;
let connections: IDBDatabase[];
let failing: Failing;
let sent: { name: string; key: string | null; account: string | null }[];
let answer: (name: string) => Promise<Response>;
let queryClient: QueryClient;

const brokenRequest = (how: Answer) => {
  const request = { error: new DOMException("Internal error", "UnknownError") };
  if (how === "fails") {
    queueMicrotask(() => (request as unknown as { onerror?: () => void }).onerror?.());
  }
  return request as unknown as IDBOpenDBRequest;
};

function openOnDevice(name: string, version?: number): IDBOpenDBRequest {
  const how = failing.open ?? "works";
  if (how !== "works") return brokenRequest(how);
  const request = storage.open(name, version);
  request.addEventListener("success", () => connections.push(request.result));
  return request;
}

function breakableStore(method: "add" | "getAll" | "delete") {
  const real = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest;
  vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
    this: IDBObjectStore,
    ...args: unknown[]
  ): IDBRequest {
    const how = failing[method] ?? "works";
    if (how === "works" || this.name !== OUTBOX_STORE) return real.apply(this, args);
    if (how === "fails") this.transaction.abort();
    return brokenRequest(how);
  });
}

const edit = (name: string) =>
  sendWrite({
    method: "PATCH",
    path: `/api/tasks/${name}`,
    body: { title: name },
    label: `Rename ${name}`,
  });

const sentNames = () => sent.map(({ name }) => name);
const settle = () => new Promise((r) => setTimeout(r, 30));
const outcomeOf = (write: Promise<unknown>) => write.catch((error: unknown) => error);
const goOnline = (online: boolean) => onlineManager.setOnline(online);

async function start(userId = "ada") {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  void startOfflineRuntime(userId, queryClient);
  for (let waited = 0; waited < APP_SHOWN_WITHIN_MS && !isRuntimeReady(userId); waited += 100) {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(100);
  }
  vi.useRealTimers();
}

async function reload(nowFailing: Failing = {}, userId = "ada") {
  stopOfflineRuntime();
  await settle();
  failing = nowFailing;
  await start(userId);
}

async function storeOffline(name: string) {
  goOnline(false);
  await expect(edit(name)).resolves.toEqual({ status: "queued" });
}

async function storedOnDevice(userId = "ada"): Promise<string[]> {
  failing = {};
  const db = await openOfflineDb(userId);
  const rows = await db.getAll<QueuedWrite>(OUTBOX_STORE);
  db.close();
  return rows.map(({ label }) => label.replace("Rename ", ""));
}

function holdFirstAnswer() {
  let release = () => undefined as void;
  const first = new Promise<Response>((resolve) => {
    release = () => resolve(Response.json({ ok: true }));
  });
  answer = (name) => (name === "first" ? first : Promise.resolve(Response.json({ ok: true })));
  return release;
}

beforeEach(() => {
  localStorage.clear();
  storage = new IDBFactory();
  connections = [];
  failing = {};
  vi.stubGlobal("indexedDB", {
    open: openOnDevice,
    deleteDatabase: (name: string) => storage.deleteDatabase(name),
  });
  breakableStore("add");
  breakableStore("getAll");
  breakableStore("delete");
  sent = [];
  answer = () => Promise.resolve(Response.json({ ok: true }));
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const name = path.replace("/api/tasks/", "");
    sent.push({
      name,
      key: headers.get(IDEMPOTENCY_KEY_HEADER),
      account: headers.get(ACCOUNT_HEADER),
    });
    return answer(name);
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  goOnline(true);
  queryClient = new QueryClient();
});

afterEach(() => {
  stopOfflineRuntime();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  goOnline(true);
});

describe.each<[string, Failing]>([
  ["fails to open", { open: "fails" }],
  ["never opens", { open: "never" }],
  ["can't be read", { getAll: "fails" }],
  ["never answers a read", { getAll: "never" }],
])("storage that %s", (_what, broken) => {
  it("shows the app, off, and sends an online edit once as its account", async () => {
    failing = broken;
    await start();
    expect(isRuntimeReady("ada")).toBe(true);
    expect(isStorageOff()).toBe(true);
    await expect(edit("a")).resolves.toEqual(SENT);
    expect(sent).toMatchObject([{ name: "a", account: "ada" }]);
  });

  it("refuses an offline edit with the reason, and never sends it", async () => {
    failing = broken;
    await start();
    goOnline(false);
    expect(await outcomeOf(edit("a"))).toMatchObject(NEEDS_CONNECTION);
    goOnline(true);
    await settle();
    expect(sent).toEqual([]);
  });

  it("keeps an edit stored earlier, and asks about it once a newer one has been sent", async () => {
    await start();
    await storeOffline("stored");
    goOnline(true);
    await reload(broken);
    expect(pendingWriteCount()).toBeNull();
    await expect(edit("newer")).resolves.toEqual(SENT);

    await reload();
    await settle();
    expect(sentNames()).toEqual(["newer"]);
    expect(activeOutbox()?.getStatus()).toMatchObject({ pending: 1, blockedReason: "held" });
  });

  it("sends an edit stored earlier without asking when nothing newer was sent", async () => {
    await start();
    await storeOffline("stored");
    await reload(broken);
    await outcomeOf(edit("refused"));
    goOnline(true);
    await reload();
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
    expect(sentNames()).toEqual(["stored"]);
  });
});

describe("a tab whose offline saving is off", () => {
  beforeEach(async () => {
    failing = { open: "fails" };
    await start();
  });

  it("stays off when the storage works again, until it is reloaded", async () => {
    failing = {};
    await edit("a");
    await startOfflineRuntime("ada", queryClient);
    expect(isStorageOff()).toBe(true);
    await reload();
    expect(isStorageOff()).toBe(false);
  });

  it("sends an edit only after the one before it is answered", async () => {
    const answerFirst = holdFirstAnswer();
    const both = Promise.all([edit("first"), edit("second")]);
    await settle();
    expect(sentNames()).toEqual(["first"]);
    answerFirst();
    await both;
    expect(sentNames()).toEqual(["first", "second"]);
  });

  it("sends the next edit after one the server refuses, and hands on the refusal", async () => {
    answer = (name) =>
      Promise.resolve(
        name === "gone"
          ? Response.json({ error: "No such task" }, { status: 404 })
          : Response.json({ ok: true })
      );
    const refused = outcomeOf(edit("gone"));
    await expect(edit("next")).resolves.toEqual(SENT);
    expect(await refused).toMatchObject({ status: 404, message: "No such task" });
  });

  it("notes a direct edit before it leaves, so closing the tab mid-request loses nothing", async () => {
    let notedInTime = false;
    answer = () => {
      notedInTime = sentDirectlyAt("ada") !== null;
      return Promise.resolve(Response.json({ ok: true }));
    };
    await edit("a");
    expect(notedInTime).toBe(true);
  });

  it("still sends edits when localStorage is refused too", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    await expect(edit("a")).resolves.toEqual(SENT);
  });

  it("doesn't send an edit as the next account when the tab switches before its turn", async () => {
    const answerFirst = holdFirstAnswer();
    const first = outcomeOf(edit("first"));
    await settle();
    const second = outcomeOf(edit("second"));
    failing = {};
    await startOfflineRuntime("bob", queryClient);
    answerFirst();
    expect(await first).toMatchObject({ code: "account_mismatch" });
    expect(await second).toMatchObject({ code: "account_mismatch" });
    expect(sentNames()).toEqual(["first"]);
    expect(isStorageOff()).toBe(false);
  });
});

it("doesn't send an edit made while opening once the tab has switched account", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  failing = { open: "never" };
  void startOfflineRuntime("ada", queryClient);
  const made = outcomeOf(edit("a"));
  failing = {};
  await vi.advanceTimersByTimeAsync(100);
  void startOfflineRuntime("bob", queryClient);
  await vi.advanceTimersByTimeAsync(APP_SHOWN_WITHIN_MS);
  expect(await made).toMatchObject({ code: "account_mismatch" });
  expect(sent).toEqual([]);
});

describe("storage that stops working in a running tab", () => {
  beforeEach(() => start());

  it("sends an online edit it can't store directly, once, and turns off", async () => {
    failing = { add: "fails" };
    await expect(edit("a")).resolves.toEqual(SENT);
    expect(sentNames()).toEqual(["a"]);
    expect(isStorageOff()).toBe(true);
  });

  it("sends edits made together in the order they were made", async () => {
    failing = { add: "fails" };
    await Promise.all([edit("a"), edit("b"), edit("c")]);
    expect(sentNames()).toEqual(["a", "b", "c"]);
  });

  it("refuses an offline edit it can't store, and keeps the ones it did", async () => {
    await storeOffline("stored");
    failing = { add: "fails" };
    expect(await outcomeOf(edit("a"))).toMatchObject(NEEDS_CONNECTION);
    expect(await storedOnDevice()).toEqual(["stored"]);
  });

  it("turns off when the queue can't be read, and sends its edits after a reload", async () => {
    await storeOffline("stored");
    failing = { getAll: "fails" };
    goOnline(true);
    await vi.waitFor(() => expect(isStorageOff()).toBe(true));
    expect(sent).toEqual([]);
    await reload();
    await vi.waitFor(() => expect(sentNames()).toEqual(["stored"]));
  });

  it("sends an accepted edit it can't remove again under the same key", async () => {
    failing = { delete: "fails" };
    await expect(edit("a")).resolves.toEqual({ status: "queued" });
    await vi.waitFor(() => expect(isStorageOff()).toBe(true));
    await reload();
    await vi.waitFor(() => expect(sentNames()).toEqual(["a", "a"]));
    expect(sent[1].key).toBe(sent[0].key);
  });

  function occupyQueue() {
    const store = connections[0].transaction(OUTBOX_STORE, "readwrite").objectStore(OUTBOX_STORE);
    let isReleased = false;
    const keepBusy = () => {
      if (!isReleased) store.count().onsuccess = keepBusy;
    };
    keepBusy();
    return () => void (isReleased = true);
  }

  it("counts an edit that is slow to store as still being saved, however long it takes", async () => {
    const release = occupyQueue();
    const outcome = vi.fn();
    goOnline(false);
    const edited = edit("a");
    edited.then(outcome, outcome);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    vi.useRealTimers();
    await settle();
    expect(outcome).not.toHaveBeenCalled();
    expect(isStorageOff()).toBe(false);

    release();
    await expect(edited).resolves.toEqual({ status: "queued" });
    goOnline(true);
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
    expect(sentNames()).toEqual(["a"]);
  });

  it("doesn't hold reads up for ever behind an edit that is slow to store", async () => {
    const release = occupyQueue();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const edited = edit("a");
    const loaded = api.get("/api/tasks/read");
    await vi.advanceTimersByTimeAsync(50_000);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    await loaded;
    expect(sentNames()).toEqual(["read"]);
    vi.useRealTimers();
    release();
    await edited;
  });
});

describe("edits older than one sent directly", () => {
  beforeEach(async () => {
    await start();
    await storeOffline("stored");
    goOnline(true);
    await reload({ open: "fails" });
    await edit("newer");
    sent = [];
    await reload();
  });

  it("are held, with newer ones behind them, until the person decides", async () => {
    await expect(edit("newest")).resolves.toEqual({ status: "queued" });
    goOnline(false);
    goOnline(true);
    await reload();
    await settle();
    expect(activeOutbox()?.getStatus()).toMatchObject({ blockedReason: "held", pending: 2 });
    expect(sent).toEqual([]);
  });

  it("are sent first when the person says so, and not asked about again", async () => {
    await edit("newest");
    activeOutbox()?.sendHeld();
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
    expect(sentNames()).toEqual(["stored", "newest"]);
    expect(sentDirectlyAt("ada")).toBeNull();
  });

  it("are the only ones deleted when the person says so", async () => {
    await edit("newest");
    await activeOutbox()?.discardHeld();
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
    expect(sentNames()).toEqual(["newest"]);
  });

  it("are asked about before offering to retry one that kept failing", async () => {
    stopOfflineRuntime();
    const db = await openOfflineDb("ada");
    const [stored] = await db.getAll<QueuedWrite>(OUTBOX_STORE);
    await db.put(OUTBOX_STORE, { ...stored, stuck: true });
    db.close();
    await reload();
    expect(activeOutbox()?.getStatus()).toMatchObject({ blockedReason: "held" });
  });

  it("don't concern another account", async () => {
    await reload({}, "bob");
    await expect(edit("bob")).resolves.toEqual(SENT);
    expect(sent).toMatchObject([{ name: "bob", account: "bob" }]);
    expect(await storedOnDevice("ada")).toEqual(["stored"]);
  });

  it("are forgotten with the rest of the account at sign-out, but not when deleting fails", async () => {
    vi.spyOn(storage, "deleteDatabase").mockImplementationOnce(() => brokenRequest("fails"));
    await expect(wipeOfflineData("ada")).rejects.toThrow("Internal error");
    expect(sentDirectlyAt("ada")).not.toBeNull();
    await wipeOfflineData("ada");
    expect(sentDirectlyAt("ada")).toBeNull();
  });
});

it("forgets that an edit was sent directly once nothing older is stored", async () => {
  noteSentDirectly("ada");
  await start();
  expect(sentDirectlyAt("ada")).toBeNull();
  await expect(edit("a")).resolves.toEqual(SENT);
});

it("holds waiting edits in a working tab when another tab has sent a newer one directly", async () => {
  await start();
  await storeOffline("stored");
  noteSentDirectly("ada");
  goOnline(true);
  await settle();
  expect(sent).toEqual([]);
  expect(activeOutbox()?.getStatus()).toMatchObject({ blockedReason: "held" });
});

describe("a connection that closes under a running tab", () => {
  beforeEach(() => start());

  async function browserDropsConnection() {
    forceCloseDatabase(connections[0] as unknown as Parameters<typeof forceCloseDatabase>[0]);
    await vi.waitFor(() => expect(activeOutbox()).toBeNull());
  }

  it("is opened again by the next sign-in after another tab signed out", async () => {
    await deleteOfflineDb("ada");
    expect(activeOutbox()).toBeNull();
    await startOfflineRuntime("ada", queryClient);
    expect(activeOutbox()).not.toBeNull();
  });

  it("is opened again by itself when edits are waiting, and sends them", async () => {
    await storeOffline("stored");
    await browserDropsConnection();
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(1));
    goOnline(true);
    await vi.waitFor(() => expect(sentNames()).toEqual(["stored"]));
  });

  it("stays closed when another tab signed out, though edits were waiting", async () => {
    await storeOffline("stored");
    await deleteOfflineDb("ada");
    await settle();
    expect(activeOutbox()).toBeNull();
    expect(await storage.databases()).toEqual([]);
  });

  it("is opened again by the next edit, which follows the stored ones", async () => {
    await storeOffline("stored");
    await browserDropsConnection();
    expect(isStorageOff()).toBe(false);
    goOnline(true);
    await edit("newer");
    await vi.waitFor(() => expect(sentNames()).toEqual(["stored", "newer"]));
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
  });

  it("turns offline saving off when it can't be opened again", async () => {
    await browserDropsConnection();
    failing = { open: "fails" };
    await expect(edit("a")).resolves.toEqual(SENT);
    expect(isStorageOff()).toBe(true);
  });

  it("doesn't lose an edit made before the tab hears of it", async () => {
    goOnline(false);
    connections[0].close();
    expect(activeOutbox()).not.toBeNull();
    await expect(edit("a")).resolves.toEqual({ status: "queued" });
    expect(await storedOnDevice()).toEqual(["a"]);
  });

  it("resends an edit cut off mid-request under the same key", async () => {
    answer = () => new Promise(() => undefined);
    const cutOff = edit("a");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await browserDropsConnection();
    await expect(cutOff).resolves.toEqual({ status: "queued" });

    answer = () => Promise.resolve(Response.json({}));
    await startOfflineRuntime("ada", queryClient);
    await vi.waitFor(() => expect(pendingWriteCount()).toBe(0));
    expect(sentNames()).toEqual(["a", "a"]);
    expect(sent[1].key).toBe(sent[0].key);
  });

  it("leaves nothing listening on it", async () => {
    await browserDropsConnection();
    expect(queryClient.getQueryCache().hasListeners()).toBe(false);
    expect(onlineManager.hasListeners()).toBe(false);
    expect(accountInUse()).toBe("ada");
    await settle();
    expect(connections).toHaveLength(1);
  });
});
