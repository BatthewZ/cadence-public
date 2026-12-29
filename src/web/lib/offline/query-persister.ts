import type {
  Query,
  QueryCacheNotifyEvent,
  QueryClient,
  QueryKey,
  QueryStatus,
} from "@tanstack/react-query";
import {
  type PersistedClient,
  type Persister,
  persistQueryClientRestore,
  persistQueryClientSave,
} from "@tanstack/react-query-persist-client";

import { KV_STORE, type OfflineDb } from "./idb";
import { isOfflineQueryKey } from "./persisted-queries";

const CACHE_KEY = "query-cache";
export const OFFLINE_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SAVE_THROTTLE_MS = 1_000;

const BUSTER = __APP_VERSION__;

type SavedQuery = PersistedClient["clientState"]["queries"][number] & { changedAt?: number };

// Not dataUpdatedAt alone: an edit made here leaves it as it was.
const lastChange = ({ changedAt = 0, state }: SavedQuery) =>
  Math.max(changedAt, state.dataUpdatedAt);

export function mergeSavedCache(
  saved: PersistedClient | undefined,
  incoming: PersistedClient,
  now: number = Date.now()
): PersistedClient {
  const savedQueries: SavedQuery[] | undefined =
    saved?.buster === incoming.buster ? saved.clientState?.queries : undefined;
  if (!Array.isArray(savedQueries)) return incoming;
  const byHash = new Map<string, SavedQuery>(
    incoming.clientState.queries.map((query) => [query.queryHash, query])
  );
  for (const query of savedQueries) {
    if (!isOfflineQueryKey(query.queryKey)) continue;
    const mine = byHash.get(query.queryHash);
    const keep = mine
      ? lastChange(query) > lastChange(mine)
      : now - query.state.dataUpdatedAt < OFFLINE_CACHE_MAX_AGE_MS;
    if (keep) byHash.set(query.queryHash, query);
  }
  return { ...incoming, clientState: { ...incoming.clientState, queries: [...byHash.values()] } };
}

function idbPersister(db: OfflineDb): Persister {
  return {
    persistClient: (client) =>
      db.update<PersistedClient>(KV_STORE, CACHE_KEY, (saved) => mergeSavedCache(saved, client)),
    restoreClient: () => db.get<PersistedClient>(KV_STORE, CACHE_KEY),
    removeClient: () => db.delete(KV_STORE, CACHE_KEY),
  };
}

const mapQueries = (
  client: PersistedClient,
  change: (query: SavedQuery) => SavedQuery
): PersistedClient => ({
  ...client,
  clientState: { ...client.clientState, queries: client.clientState.queries.map(change) },
});

async function readSavedCache(persister: Persister): Promise<PersistedClient | undefined> {
  try {
    return await persister.restoreClient();
  } catch (error) {
    console.warn("[offline] couldn't read the saved data; carrying on without it", error);
    return undefined;
  }
}

export async function restoreQueryCache(
  queryClient: QueryClient,
  db: OfflineDb,
  isCurrent: () => boolean
): Promise<void> {
  const persister = idbPersister(db);
  try {
    await persistQueryClientRestore({
      queryClient,
      persister: {
        ...persister,
        restoreClient: async () => {
          const saved = await readSavedCache(persister);
          return isCurrent() ? saved : undefined;
        },
      },
      maxAge: OFFLINE_CACHE_MAX_AGE_MS,
      buster: BUSTER,
    });
  } catch (error) {
    console.warn("[offline] the saved data couldn't be used or dropped", error);
  }
}

const CACHE_CHANGE_EVENTS: ReadonlySet<QueryCacheNotifyEvent["type"]> = new Set([
  "added",
  "removed",
  "updated",
]);

function withoutFetchError(client: PersistedClient): PersistedClient {
  return mapQueries(client, (query) =>
    query.state.status === "error"
      ? {
          ...query,
          state: {
            ...query.state,
            status: "success" as const,
            error: null,
            fetchFailureCount: 0,
            fetchFailureReason: null,
          },
        }
      : query
  );
}

function isSavedQuery(query: { queryKey: QueryKey; state: { status: QueryStatus } }): boolean {
  return query.state.status === "success" && isOfflineQueryKey(query.queryKey);
}

export function saveQueryCacheChanges(queryClient: QueryClient, db: OfflineDb): () => void {
  const persister = idbPersister(db);
  const changedAt = new Map<string, number>();
  let scheduledSave: ReturnType<typeof setTimeout> | null = null;

  const saveUnsavedChanges = () => {
    if (scheduledSave === null) return;
    clearTimeout(scheduledSave);
    scheduledSave = null;
    void persistQueryClientSave({
      queryClient,
      persister: {
        ...persister,
        persistClient: (client) =>
          persister.persistClient(
            mapQueries(withoutFetchError(client), (query) => ({
              ...query,
              changedAt: changedAt.get(query.queryHash),
            }))
          ),
      },
      buster: BUSTER,
      dehydrateOptions: {
        shouldDehydrateQuery: (query) =>
          query.state.data !== undefined && isOfflineQueryKey(query.queryKey),
        shouldDehydrateMutation: () => false,
      },
    }).catch(() => undefined);
  };
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    const query = event.query as Query;
    if (event.type === "updated" && event.action.type === "success") {
      changedAt.set(query.queryHash, Date.now());
    }
    if (!CACHE_CHANGE_EVENTS.has(event.type) || !isSavedQuery(query)) return;
    scheduledSave ??= setTimeout(saveUnsavedChanges, SAVE_THROTTLE_MS);
  });
  const onVisibility = () => {
    if (document.visibilityState === "hidden") saveUnsavedChanges();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", saveUnsavedChanges);
  return () => {
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", saveUnsavedChanges);
    saveUnsavedChanges();
  };
}
