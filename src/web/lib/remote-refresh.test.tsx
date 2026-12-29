import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/web/lib/api/client";
import { countDirectWrite } from "@/web/lib/api/client-writes";
import { deleteOfflineDb } from "@/web/lib/offline/idb";
import { WRITE_TIMEOUT_MS } from "@/web/lib/offline/perform-write";
import {
  activeOutbox,
  isStorageOff,
  startOfflineRuntime,
  stopOfflineRuntime,
} from "@/web/lib/offline/runtime";
import { sendWrite } from "@/web/lib/offline/send-write";
import { projectTasksQuery } from "@/web/lib/queries";
import { taskFixture } from "@/web/test-fixtures";

import { remoteRefreshFor } from "./remote-refresh";

const KEY = ["projects", "p1", "tasks"];

let qc: QueryClient;
let heldWrites: Map<string, () => void>;

const clientWithQuery = () => {
  const client = new QueryClient();
  client.setQueryData(KEY, "loaded");
  return client;
};

const isStale = (client = qc) => client.getQueryState(KEY)?.isInvalidated;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function write(id: string) {
  const path = `/api/tasks/${id}`;
  const sent = sendWrite({ method: "PATCH", path, body: {}, label: `Edit ${id}` });
  await vi.waitFor(() => expect(activeOutbox()?.getStatus().sending).toBeGreaterThan(0));
  return sent;
}

async function answerWrite(id: string) {
  await vi.waitFor(() => expect(heldWrites.has(id)).toBe(true));
  heldWrites.get(id)?.();
  await settle();
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  heldWrites = new Map();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (path: string) =>
        new Promise<Response>((resolve) =>
          heldWrites.set(path.split("/").at(-1) ?? "", () => resolve(Response.json({})))
        )
    )
  );
  qc = new QueryClient();
  await startOfflineRuntime("u1", qc);
  qc.setQueryData(KEY, "loaded");
});

afterEach(() => {
  stopOfflineRuntime();
  vi.unstubAllGlobals();
});

describe("remoteRefreshFor", () => {
  it("reloads at once when this device has no unsettled write", async () => {
    remoteRefreshFor(qc).refresh(KEY);
    await settle();
    expect(isStale()).toBe(true);
  });

  it("waits for every unsettled write, not just the one before it", async () => {
    void write("a");
    void write("b");
    remoteRefreshFor(qc).refresh(KEY);

    await answerWrite("a");
    expect(isStale()).toBe(false);
    await answerWrite("b");
    expect(isStale()).toBe(true);
  });

  it("reloads without waiting for stored edits while offline saving is off", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onlineManager.setOnline(false);
    await sendWrite({ method: "PATCH", path: "/api/tasks/a", body: {}, label: "Edit a" });
    stopOfflineRuntime();
    await settle();
    onlineManager.setOnline(true);
    const opening = vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("Internal error", "UnknownError");
    });
    await startOfflineRuntime("u1", qc);
    opening.mockRestore();
    qc.setQueryData(KEY, "loaded");
    expect(isStorageOff()).toBe(true);

    remoteRefreshFor(qc).refresh(KEY);
    await settle();
    expect(isStale()).toBe(true);
  });

  it("follows the queue across the runtime stopping and starting again", async () => {
    remoteRefreshFor(qc);
    stopOfflineRuntime();
    await startOfflineRuntime("u1", qc);
    qc.setQueryData(KEY, "loaded");
    void write("a");
    remoteRefreshFor(qc).refresh(KEY);
    await settle();
    expect(isStale()).toBe(false);

    await answerWrite("a");
    expect(isStale()).toBe(true);
  });

  describe("while a queue whose connection was closed is opening again", () => {
    let openAgain: (works: boolean) => void;

    beforeEach(async () => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const storage = new IDBFactory();
      await deleteOfflineDb("u1");
      vi.stubGlobal("indexedDB", {
        open: (name: string, version: number) => {
          const request = {} as IDBOpenDBRequest;
          openAgain = (works) => {
            if (works) Object.assign(storage.open(name, version), handlersOf(request));
            else request.onerror?.(new Event("error"));
          };
          return request;
        },
      });
    });

    afterEach(() => vi.restoreAllMocks());

    const handlersOf = (request: IDBOpenDBRequest) => ({
      onupgradeneeded(this: IDBOpenDBRequest, event: IDBVersionChangeEvent) {
        Object.assign(request, { result: this.result });
        request.onupgradeneeded?.(event);
      },
      onsuccess(this: IDBOpenDBRequest, event: Event) {
        Object.assign(request, { result: this.result });
        request.onsuccess?.(event);
      },
    });

    const edit = () =>
      sendWrite({ method: "PATCH", path: "/api/tasks/a", body: {}, label: "Edit a" });

    it.each([
      ["opens", true],
      ["fails", false],
    ])("waits for an edit made meanwhile, when it %s", async (_name, works) => {
      const refresher = remoteRefreshFor(qc);
      const sent = edit();
      refresher.refresh(KEY);
      await settle();
      expect(isStale()).toBe(false);

      openAgain(works);
      await vi.waitFor(() => expect(heldWrites.has("a")).toBe(true));
      await settle();
      expect(isStale()).toBe(false);
      await answerWrite("a");
      await sent;
      expect(isStale()).toBe(true);
    });

    it("stops waiting when the edit is refused", async () => {
      remoteRefreshFor(qc);
      const refused = edit().catch((error: unknown) => error);
      remoteRefreshFor(qc).refresh(KEY);
      await settle();
      onlineManager.setOnline(false);
      openAgain(false);
      expect(await refused).toBeInstanceOf(Error);
      await settle();
      expect(isStale()).toBe(true);
    });
  });

  it("keeps each client's reloads to itself", async () => {
    const other = clientWithQuery();
    remoteRefreshFor(other);
    void write("a");
    remoteRefreshFor(qc).refresh(KEY);

    await answerWrite("a");
    expect(isStale()).toBe(true);
    expect(isStale(other)).toBe(false);
  });

  it("gives one client the same refresher every time", () => {
    expect(remoteRefreshFor(qc).refresh).toBe(remoteRefreshFor(qc).refresh);
  });

  describe("with a fetch of the query already running", () => {
    let reads: ((data: string) => void)[];
    let unwatch: () => void;

    beforeEach(() => {
      reads = [];
      const queryFn = () => new Promise<string>((resolve) => reads.push(resolve));
      unwatch = new QueryObserver(qc, { queryKey: KEY, queryFn, staleTime: Infinity }).subscribe(
        () => {}
      );
    });

    afterEach(() => unwatch());

    it("replaces one that may predate the change, and reloads no more than that", async () => {
      void qc.refetchQueries({ queryKey: KEY });
      remoteRefreshFor(qc).refresh(KEY);
      expect(reads).toHaveLength(2);

      reads[0]("before the change");
      reads[1]("after the change");
      await settle();
      expect(qc.getQueryData(KEY)).toBe("after the change");
      expect(reads).toHaveLength(2);
    });

    it("does not show one that started before a write was settled", async () => {
      let answer = () => {};
      const sent = countDirectWrite(() => new Promise<void>((resolve) => (answer = resolve)));
      remoteRefreshFor(qc).refresh(KEY);
      void qc.refetchQueries({ queryKey: KEY });
      answer();
      await sent;
      expect(reads).toHaveLength(2);

      reads[0]("before the write");
      await settle();
      expect(qc.getQueryData(KEY)).toBe("loaded");
      reads[1]("after the write");
      await settle();
      expect(qc.getQueryData(KEY)).toBe("after the write");
    });
  });

  it("stops holding reloads for a direct write once that has run out of time", async () => {
    vi.useFakeTimers();
    try {
      const sent = api.post("/api/webhooks/w1/test", {}).catch((error: unknown) => error);
      remoteRefreshFor(qc).refresh(KEY);
      await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS - 1);
      expect(isStale()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(isStale()).toBe(true);
      expect(await sent).toMatchObject({ name: "OfflineError" });
    } finally {
      vi.useRealTimers();
    }
  });

  describe("with a task list that is slow to load", () => {
    const POLL_MS = 1_500;
    const TASKS = projectTasksQuery("slow");
    let secondsToLoad: number;
    let downloads: number;
    let atOnce: number;
    let mostAtOnce: number;
    let unwatch: () => void;

    const download = (_path: string, { signal }: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        downloads++;
        mostAtOnce = Math.max(mostAtOnce, ++atOnce);
        const tasks = [taskFixture({ title: "Theirs" })];
        const arrive = () => {
          atOnce--;
          resolve(Response.json({ tasks }));
        };
        const timer = secondsToLoad === Infinity ? 0 : setTimeout(arrive, secondsToLoad * 1000);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          atOnce--;
          reject(new DOMException("", "AbortError"));
        });
      });

    const title = () => qc.getQueryData(TASKS.queryKey)?.tasks[0].title;
    const showMine = () =>
      qc.setQueryData(TASKS.queryKey, { tasks: [taskFixture({ title: "Mine" })] });

    async function pollUntilShown(limitMs: number) {
      for (let waited = 0; waited < limitMs && title() !== "Theirs"; waited += POLL_MS) {
        await vi.advanceTimersByTimeAsync(POLL_MS);
        remoteRefreshFor(qc).refreshAndRetryFailed([]);
      }
    }

    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("fetch", vi.fn(download));
      downloads = atOnce = mostAtOnce = 0;
      showMine();
      unwatch = new QueryObserver(qc, { ...TASKS, staleTime: Infinity }).subscribe(() => {});
    });

    afterEach(() => {
      unwatch();
      vi.useRealTimers();
    });

    it.each([20, 60])("shows one that always takes %d s, one download at a time", async (s) => {
      secondsToLoad = s;
      remoteRefreshFor(qc).refresh(TASKS.queryKey);
      await pollUntilShown(5 * 60_000);
      expect(title()).toBe("Theirs");
      expect(mostAtOnce).toBe(1);
      expect(downloads).toBe(1);
    });

    it("asks again for one that never answers, and shows it once the server recovers", async () => {
      secondsToLoad = Infinity;
      remoteRefreshFor(qc).refresh(TASKS.queryKey);
      await pollUntilShown(3 * 60_000);
      const askedWhileDown = downloads;
      expect(askedWhileDown).toBeGreaterThan(1);

      secondsToLoad = 1;
      await pollUntilShown(6 * 60_000);
      expect(title()).toBe("Theirs");
      expect(downloads).toBe(askedWhileDown + 1);
    });
  });
});
