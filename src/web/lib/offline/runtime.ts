import { onlineManager, type QueryClient } from "@tanstack/react-query";

import { notifyUnauthorized } from "@/web/lib/api/client";
import { deviceChanges } from "@/web/lib/api/client-writes";
import { requestPersistentStorage } from "@/web/lib/pwa";

import { reportOtherAccount, setAccountInUse } from "./account";
import { deleteOfflineDb, type OfflineDb, openOfflineDb, withinDeadline } from "./idb";
import { Outbox } from "./outbox";
import { startOfflinePrefetch } from "./prefetch";
import { restoreQueryCache, saveQueryCacheChanges } from "./query-persister";
import { setReadBarrier } from "./read-barrier";
import { Lifetime, type Started } from "./runtime-lifetime";
import { forgetSentDirectly } from "./sent-directly";

interface Runtime {
  userId: string;
  queryClient: QueryClient;
  lifetime: Lifetime;
  ready: Promise<void>;
  settled: boolean;
  outbox: Outbox | null;
  storageIsOff: boolean;
  lastEdit: Promise<unknown>;
}

let current: Runtime | null = null;
const runtimeListeners = new Set<() => void>();

export function isOnline(): boolean {
  return onlineManager.isOnline();
}

export function activeOutbox(): Outbox | null {
  return current?.outbox ?? null;
}

export function subscribeRuntime(listener: () => void): () => void {
  runtimeListeners.add(listener);
  return () => void runtimeListeners.delete(listener);
}

function notifyRuntime(): void {
  for (const listener of runtimeListeners) listener();
}

async function openDatabase(userId: string): Promise<Started<OfflineDb>> {
  const db = await openOfflineDb(userId);
  return [db, () => db.close()];
}

function followClosing(runtime: Runtime, db: OfflineDb): Started<void> {
  const { lifetime } = runtime;
  const stop = db.onClosed((closedBy) => {
    if (lifetime.isOver()) return;
    const areEditsWaiting = !!runtime.outbox?.pendingCount();
    lifetime.end();
    console.warn(`[offline] ${closedBy} closed this account's storage`);
    notifyRuntime();
    // Not after another tab closed it: that tab signed out, and opening makes the storage again.
    if (closedBy === "browser" && areEditsWaiting && current === runtime) {
      void openIfClosed(runtime);
    }
  });
  return [undefined, stop];
}

function turnStorageOff(runtime: Runtime, reason: unknown): void {
  if (runtime.lifetime.isOver()) return;
  runtime.lifetime.end();
  runtime.storageIsOff = true;
  console.warn("[offline] this device's storage doesn't work; offline saving is off", reason);
  notifyRuntime();
}

function openQueue(runtime: Runtime, db: OfflineDb): Started<Outbox> {
  const { userId, queryClient } = runtime;
  const outbox = new Outbox({
    db,
    userId,
    isOnline,
    onDrained: () => void queryClient.invalidateQueries(),
    onUnauthorized: notifyUnauthorized,
    onOtherAccount: reportOtherAccount,
    onStorageFailed: (error) => turnStorageOff(runtime, error),
  });
  return [outbox, () => outbox.stop()];
}

function followConnection(outbox: Outbox): Started<void> {
  return [undefined, onlineManager.subscribe((online) => outbox.setOnline(online))];
}

async function whenEditsSettle(): Promise<void> {
  await current?.lastEdit;
  await activeOutbox()?.whenSettled();
}

function publishQueue(runtime: Runtime, outbox: Outbox): Started<void> {
  runtime.outbox = outbox;
  return [undefined, () => (runtime.outbox = null)];
}

function refreshInBackground(
  { lifetime, queryClient }: Runtime,
  db: OfflineDb,
  outbox: Outbox
): Started<void> {
  const stop = startOfflinePrefetch({
    qc: queryClient,
    db,
    outbox,
    isCurrent: () => !lifetime.isOver(),
  });
  return [undefined, stop];
}

async function startSteps(runtime: Runtime): Promise<void> {
  const { lifetime, queryClient, userId } = runtime;
  const db = await lifetime.keepWhenReady(openDatabase(userId));
  lifetime.keep(followClosing(runtime, db));
  void requestPersistentStorage();
  await lifetime.wait(restoreQueryCache(queryClient, db, () => !lifetime.isOver()));
  lifetime.keep([undefined, saveQueryCacheChanges(queryClient, db)]);
  const outbox = lifetime.keep(openQueue(runtime, db));
  lifetime.keep(followConnection(outbox));
  await lifetime.wait(outbox.start());
  lifetime.keep(publishQueue(runtime, outbox));
  lifetime.keep(refreshInBackground(runtime, db, outbox));
}

async function boot(runtime: Runtime): Promise<void> {
  try {
    await withinDeadline(startSteps(runtime));
  } catch (err) {
    turnStorageOff(runtime, err);
  }
}

function begin(runtime: Runtime): Promise<void> {
  runtime.lifetime = new Lifetime();
  runtime.settled = false;
  runtime.ready = boot(runtime).finally(() => {
    runtime.settled = true;
    notifyRuntime();
  });
  return runtime.ready;
}

export function startOfflineRuntime(userId: string, queryClient: QueryClient): Promise<void> {
  if (current?.userId === userId) return openIfClosed(current);
  if (current) stopOfflineRuntime();
  queryClient.clear();
  setAccountInUse(userId);
  setReadBarrier(whenEditsSettle);
  current = {
    userId,
    queryClient,
    lifetime: new Lifetime(),
    ready: Promise.resolve(),
    settled: false,
    outbox: null,
    storageIsOff: false,
    lastEdit: Promise.resolve(),
  };
  return begin(current);
}

function openIfClosed(runtime: Runtime): Promise<void> {
  const { settled, outbox, storageIsOff } = runtime;
  return settled && !outbox && !storageIsOff ? begin(runtime) : runtime.ready;
}

export async function reopenQueue(): Promise<void> {
  if (current) await openIfClosed(current);
}

export function isStorageOff(): boolean {
  return current?.storageIsOff ?? false;
}

export function inTurn<T>(deliver: () => Promise<T>): Promise<T> {
  if (!current) return deliver();
  const delivered = current.lastEdit.then(deliver);
  current.lastEdit = delivered.catch(() => undefined);
  return delivered;
}

export type WriteRoute = Outbox | "direct" | "needs-connection" | "account-changed";

export async function findWriteRoute(account: string): Promise<WriteRoute> {
  const runtime = current;
  if (runtime?.userId !== account) return "account-changed";
  await openIfClosed(runtime);
  if (current !== runtime) return "account-changed";
  return runtime.outbox ?? (isOnline() ? "direct" : "needs-connection");
}

export function isRuntimeReady(userId: string): boolean {
  return current?.userId === userId && current.settled;
}

export function stopOfflineRuntime(): void {
  const runtime = current;
  current = null;
  setAccountInUse(null);
  setReadBarrier(null);
  deviceChanges.forget();
  runtime?.lifetime.end();
  notifyRuntime();
}

export function pendingWriteCount(): number | null {
  if (!current) return 0;
  return current.outbox?.pendingCount() ?? null;
}

export function endOtherAccount(signedInUserId: string): void {
  if (current && current.userId !== signedInUserId) stopOfflineRuntime();
}

export async function wipeOfflineData(userId: string): Promise<void> {
  if (current?.userId === userId) stopOfflineRuntime();
  await deleteOfflineDb(userId);
  forgetSentDirectly(userId);
}
