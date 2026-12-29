// No cursors (openCursor, openKeyCursor): iOS Safari refuses them.

const DB_VERSION = 1;
export const STORAGE_DEADLINE_MS = 5_000;

export const OUTBOX_STORE = "outbox";
export const KV_STORE = "kv";

type StoreName = typeof OUTBOX_STORE | typeof KV_STORE;

export function offlineDbName(userId: string): string {
  return `cadence-offline:${userId}`;
}

export function withinDeadline<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(
      () => reject(new Error("Offline storage didn't answer in time")),
      STORAGE_DEADLINE_MS
    );
    void work.then(resolve, reject).finally(() => clearTimeout(deadline));
  });
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export type ClosedBy = "browser" | "another tab";

export interface OfflineDb {
  get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  put(store: StoreName, value: unknown, key?: IDBValidKey): Promise<IDBValidKey>;
  addAll(store: StoreName, values: unknown[]): Promise<void>;
  delete(store: StoreName, key: IDBValidKey): Promise<void>;
  update<T>(store: StoreName, key: IDBValidKey, next: (current: T | undefined) => T): Promise<void>;
  count(store: StoreName): Promise<number>;
  onClosed(listener: (closedBy: ClosedBy) => void): () => void;
  close(): void;
}

export function openOfflineDb(userId: string): Promise<OfflineDb> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(offlineDbName(userId), DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(KV_STORE)) {
        db.createObjectStore(KV_STORE);
      }
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage"));
    request.onsuccess = () => resolve(wrap(request.result));
  });
}

function wrap(db: IDBDatabase): OfflineDb {
  const closedListeners = new Set<(closedBy: ClosedBy) => void>();
  let closed: ClosedBy | "us" | null = null;

  const reportClosed = (closedBy: ClosedBy) => {
    if (closed) return;
    closed = closedBy;
    for (const listener of closedListeners) listener(closedBy);
  };
  db.onclose = () => reportClosed("browser");
  db.onversionchange = () => {
    reportClosed("another tab");
    db.close();
  };

  const begin = (name: StoreName, mode: IDBTransactionMode): IDBTransaction => {
    try {
      return db.transaction(name, mode);
    } catch (error) {
      if (error instanceof DOMException && error.name === "InvalidStateError") {
        reportClosed("browser");
      }
      throw error;
    }
  };

  const store = (name: StoreName) => begin(name, "readonly").objectStore(name);

  const change = <T>(name: StoreName, run: (s: IDBObjectStore) => T): Promise<T> =>
    new Promise((resolve, reject) => {
      const tx = begin(name, "readwrite");
      let result: T;
      try {
        result = run(tx.objectStore(name));
      } catch (error) {
        tx.abort();
        throw error;
      }
      // Not on the request's success: only a committed transaction is stored.
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted"));
    });

  return {
    get: async <T>(name: StoreName, key: IDBValidKey) =>
      (await promisify(store(name).get(key))) as T | undefined,
    getAll: async <T>(name: StoreName) => (await promisify(store(name).getAll())) as T[],
    put: async (name, value, key) =>
      (await change(name, (s) => (key === undefined ? s.put(value) : s.put(value, key)))).result,
    addAll: async (name, values) => {
      if (values.length === 0) return;
      await change(name, (s) => {
        for (const value of values) s.add(value);
      });
    },
    delete: async (name, key) => {
      await change(name, (s) => s.delete(key));
    },
    update: <T>(name: StoreName, key: IDBValidKey, next: (current: T | undefined) => T) =>
      change(name, (s) => {
        const read = s.get(key);
        read.onsuccess = () => void s.put(next(read.result as T | undefined), key);
      }),
    count: async (name) => promisify(store(name).count()),
    onClosed: (listener) => {
      if (closed && closed !== "us") listener(closed);
      else closedListeners.add(listener);
      return () => void closedListeners.delete(listener);
    },
    close: () => {
      closed = "us";
      db.close();
    },
  };
}

export function deleteOfflineDb(userId: string): Promise<void> {
  return withinDeadline(
    new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(offlineDbName(userId));
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(request.error ?? new Error("Could not delete offline storage"));
    })
  );
}
