import { onlineManager, type QueryClient, type QueryKey } from "@tanstack/react-query";

import type { Task, TaskDetail } from "@/shared/types/api";
import { api, ApiError } from "@/web/lib/api/client";
import { watchForChanges } from "@/web/lib/api/client-writes";
import {
  projectLabelsQuery,
  projectMembersQuery,
  projectQuery,
  projectTaskGroupsQuery,
  projectTasksQuery,
  savedViewsQuery,
  type SharedQuery,
  taskQuery,
  workspaceMembersQuery,
  workspaceProjectsQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";

import { KV_STORE, type OfflineDb } from "./idb";

export const PREFETCH_START_DELAY_MS = 5_000;
export const PREFETCH_INTERVAL_MS = 15 * 60_000;
export const PREFETCH_MAX_AGE_MS = 60 * 60_000;
const WORKSPACE_FRESH_MS = 5 * 60_000;
export const COMPLETED_DETAILS_PER_PROJECT = 10;
const CONCURRENCY = 2;

export interface PrefetchOutbox {
  getStatus(): { pending: number; sending: number };
}

export interface PrefetchDeps {
  qc: QueryClient;
  db: OfflineDb;
  outbox: PrefetchOutbox;
  isCurrent: () => boolean;
  isOnline?: () => boolean;
  get?: <T>(path: string) => Promise<T>;
  now?: () => number;
}

interface Loaded<T> {
  data: T;
  isKept: boolean;
}

interface ProjectStamp {
  signature: string;
  at: number;
}

interface PrefetchSummary {
  projects: number;
  loaded: number;
  skipped: number;
  failed: number;
}

class Stopped extends Error {}

const endsPass = (err: unknown) =>
  err instanceof ApiError && (err.status === 0 || err.status === 401);

const stampKey = (projectId: string) => `prefetch:project:${projectId}`;

function saveData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

async function inPool<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await run(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

function withoutSubtasks(task: Task): Task {
  const plain = { ...task };
  delete plain.subtasks;
  return plain;
}

function tasksWithDetail(tasks: Task[]): Task[] {
  const completed = tasks
    .filter((t) => t.completed)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, COMPLETED_DETAILS_PER_PROJECT);
  return [...tasks.filter((t) => !t.completed), ...completed];
}

export async function prefetchForOffline(deps: PrefetchDeps): Promise<PrefetchSummary | null> {
  const { qc, db, outbox, isCurrent } = deps;
  const get = deps.get ?? (<T>(path: string) => api.get<T>(path));
  const now = deps.now ?? Date.now;
  const online = deps.isOnline ?? (() => onlineManager.isOnline());
  const isQueueBusy = () => outbox.getStatus().pending > 0 || outbox.getStatus().sending > 0;
  const canRun = () => isCurrent() && online() && !saveData() && !isQueueBusy();
  if (!canRun()) return null;

  const load = async <T>(
    query: SharedQuery<T>,
    from?: { path: string; toCached: (loaded: T, startedAt: number) => T }
  ): Promise<Loaded<T>> => {
    const startedAt = now();
    const isOvertaken = watchForChanges(isQueueBusy);
    const loaded = await get<T>(from?.path ?? query.path);
    if (!canRun()) throw new Stopped();
    if (isOvertaken()) return { data: loaded, isKept: false };
    const data = from ? from.toCached(loaded, startedAt) : loaded;
    qc.setQueryData(query.queryKey, data, { updatedAt: startedAt });
    return { data, isKept: true };
  };
  const freshEnough = (key: QueryKey) =>
    now() - (qc.getQueryState(key)?.dataUpdatedAt ?? 0) < WORKSPACE_FRESH_MS;
  const loadUnlessFresh = async <T>(query: SharedQuery<T>): Promise<T | undefined> =>
    freshEnough(query.queryKey) ? qc.getQueryData<T>(query.queryKey) : (await load(query)).data;

  const summary: PrefetchSummary = { projects: 0, loaded: 0, skipped: 0, failed: 0 };
  try {
    const workspaces = await loadUnlessFresh(workspacesQuery());
    const projectIds: string[] = [];
    for (const ws of workspaces?.workspaces ?? []) {
      await loadUnlessFresh(workspaceQuery(ws.id));
      await loadUnlessFresh(workspaceMembersQuery(ws.id));
      const projects = await loadUnlessFresh(workspaceProjectsQuery(ws.id));
      for (const p of projects?.projects ?? []) projectIds.push(p.id);
    }
    summary.projects = projectIds.length;

    await inPool(projectIds, async (projectId) => {
      if (!canRun()) throw new Stopped();
      try {
        await prefetchProject(projectId);
      } catch (err) {
        if (err instanceof Stopped || endsPass(err)) throw new Stopped();
        summary.failed++;
      }
    });
  } catch (err) {
    if (err instanceof Stopped || endsPass(err)) return null;
    throw err;
  }
  return summary;

  async function prefetchProject(projectId: string): Promise<void> {
    const { freshness } = await get<{ freshness: unknown }>(`/api/projects/${projectId}/freshness`);
    const signature = JSON.stringify(freshness);
    const stamp = await db.get<ProjectStamp>(KV_STORE, stampKey(projectId));
    const cached = qc.getQueryData(projectTasksQuery(projectId).queryKey) !== undefined;
    if (cached && stamp?.signature === signature && now() - stamp.at < PREFETCH_MAX_AGE_MS) {
      summary.skipped++;
      return;
    }
    const at = now();
    const results = await Promise.all([
      load(projectQuery(projectId)),
      load(projectMembersQuery(projectId)),
      load(projectTaskGroupsQuery(projectId)),
      load(projectLabelsQuery(projectId)),
      load(savedViewsQuery(projectId)),
      load(projectTasksQuery(projectId), {
        path: `${projectTasksQuery(projectId).path}?include=subtasks`,
        toCached: (loaded, startedAt) => {
          seedTaskDetails(qc, projectId, loaded.tasks, startedAt);
          return { tasks: loaded.tasks.map(withoutSubtasks) };
        },
      }),
    ]);
    if (results.some(({ isKept }) => !isKept)) return;
    await db.put(KV_STORE, { signature, at } satisfies ProjectStamp, stampKey(projectId));
    summary.loaded++;
  }
}

function seedTaskDetails(
  qc: QueryClient,
  projectId: string,
  tasks: Task[],
  startedAt: number
): void {
  for (const task of tasksWithDetail(tasks)) {
    const { queryKey } = taskQuery(task.id);
    if ((qc.getQueryState(queryKey)?.dataUpdatedAt ?? 0) >= startedAt) continue;
    const detail: TaskDetail = {
      ...task,
      projectId,
      subtasks: task.subtasks ?? [],
      commentCount: task.commentCount ?? 0,
      labels: task.labels ?? [],
    };
    qc.setQueryData(queryKey, { task: detail }, { updatedAt: startedAt });
  }
}

export function startOfflinePrefetch(deps: PrefetchDeps): () => void {
  let stopped = false;
  let running = false;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    if (stopped || running) return;
    if (deps.outbox.getStatus().pending > 0) {
      retry ??= setTimeout(() => {
        retry = null;
        run();
      }, 30_000);
      return;
    }
    running = true;
    void prefetchForOffline(deps)
      .catch((err: unknown) => console.warn("[offline] background refresh failed", err))
      .finally(() => {
        running = false;
      });
  };
  const later = () => setTimeout(run, PREFETCH_START_DELAY_MS);

  const first = later();
  const interval = setInterval(run, PREFETCH_INTERVAL_MS);
  let reconnect: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = onlineManager.subscribe((isOnline) => {
    if (!isOnline) return;
    if (reconnect) clearTimeout(reconnect);
    reconnect = later();
  });

  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(interval);
    if (reconnect) clearTimeout(reconnect);
    if (retry) clearTimeout(retry);
    unsubscribe();
  };
}
