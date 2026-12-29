import { onlineManager } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";

import type { Outbox, Refusal, SyncStatus } from "./outbox";
import type { QueuedWrite } from "./perform-write";
import { activeOutbox, isStorageOff, subscribeRuntime } from "./runtime";

const subscribeOnline = (listener: () => void) => onlineManager.subscribe(listener);
const getOnline = () => onlineManager.isOnline();

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, getOnline, getOnline);
}

const OFF: SyncStatus = {
  online: true,
  pending: 0,
  sending: 0,
  state: "idle",
  blockedReason: null,
  heldUntil: null,
  nextRetryAt: null,
  lastError: null,
};

export function followActiveOutbox(
  attach: (outbox: Outbox) => () => void,
  onRuntimeChange?: () => void
): () => void {
  const attachActive = () => {
    const outbox = activeOutbox();
    return outbox ? attach(outbox) : undefined;
  };
  let detach = attachActive();
  const unsubscribeRuntime = subscribeRuntime(() => {
    detach?.();
    detach = attachActive();
    onRuntimeChange?.();
  });
  return () => {
    detach?.();
    unsubscribeRuntime();
  };
}

function subscribeStatus(listener: () => void): () => void {
  return followActiveOutbox((outbox) => outbox.subscribe(listener), listener);
}

const getStatus = () => activeOutbox()?.getStatus() ?? OFF;

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeStatus, getStatus, getStatus);
}

export function useStorageIsOff(): boolean {
  return useSyncExternalStore(subscribeRuntime, isStorageOff, isStorageOff);
}

export function useQueuedWrites(): QueuedWrite[] {
  const status = useSyncStatus();
  const [writes, setWrites] = useState<QueuedWrite[]>([]);
  const outbox = activeOutbox();
  useEffect(() => {
    if (!outbox) return;
    let cancelled = false;
    outbox.list().then(
      (rows) => {
        if (!cancelled) setWrites(rows);
      },
      (error: unknown) => {
        if (!cancelled) console.error("[offline] couldn't list the queued changes", error);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [outbox, status.pending, status.state, status.lastError]);
  return outbox ? writes : [];
}

export interface SyncActions {
  retry: () => void;
  discard: (id: number) => void;
  sendHeld: () => void;
  discardHeld: () => void;
}

const SYNC_ACTIONS: SyncActions = {
  retry: () => void activeOutbox()?.retry(),
  discard: (id) => void activeOutbox()?.discard(id),
  sendHeld: () => activeOutbox()?.sendHeld(),
  discardHeld: () => void activeOutbox()?.discardHeld(),
};

export function useSyncActions(): SyncActions {
  return SYNC_ACTIONS;
}

export function useSyncRefusals(onRefusal: (refusal: Refusal) => void): void {
  useEffect(() => followActiveOutbox((outbox) => outbox.subscribeRefusals(onRefusal)), [onRefusal]);
}
