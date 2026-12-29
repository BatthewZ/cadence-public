import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";

import { type OfflineDb, OUTBOX_STORE } from "./idb";
import {
  performWrite,
  type QueuedWrite,
  type WriteOutcome,
  type WriteRequest,
} from "./perform-write";
import { forgetSentDirectly, sentDirectlyAt } from "./sent-directly";

export type SyncState = "idle" | "syncing" | "waiting" | "blocked";

export interface SyncStatus {
  online: boolean;
  pending: number;
  sending: number;
  state: SyncState;
  blockedReason: "auth" | "stuck" | "held" | null;
  heldUntil: number | null;
  nextRetryAt: number | null;
  lastError: string | null;
}

export interface Refusal {
  write: QueuedWrite;
  status: number;
  message: string;
  code?: string;
  body: unknown;
}

export type SendAnswer =
  Exclude<WriteOutcome, { kind: "network" | "in-progress" | "other-account" }> | { kind: "queued" };

export interface NewWrite {
  request: WriteRequest;
  key: string;
}

export function queuedCount(status: SyncStatus): number {
  return Math.max(0, status.pending - status.sending);
}

export const ANSWER_DEADLINE_MS = 3_000;

export const MAX_SERVER_ERROR_ATTEMPTS = 5;
const MIN_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60_000;

interface ChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

type ChannelMessage = { type: "changed" } | { type: "drained" };

export interface OutboxDeps {
  db: OfflineDb;
  userId: string;
  isOnline: () => boolean;
  onDrained: () => void;
  onUnauthorized: () => void;
  onOtherAccount: () => void;
  onStorageFailed: (error: unknown) => void;
  fetch?: typeof fetch;
  now?: () => number;
  lock?: (name: string, run: () => Promise<void>) => Promise<void>;
  channel?: ChannelLike | null;
  answerDeadlineMs?: number;
}

interface Waiter {
  resolve: (answer: SendAnswer) => void;
  deadline: ReturnType<typeof setTimeout>;
}

function defaultLock(name: string, run: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? locks.request(name, run).then(() => undefined) : run();
}

function defaultChannel(userId: string): ChannelLike | null {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(`cadence-outbox:${userId}`);
  } catch (error) {
    console.warn("[offline] can't follow this account's queue in other tabs", error);
    return null;
  }
}

export function byReplayOrder(a: QueuedWrite, b: QueuedWrite): number {
  return a.order - b.order || (a.id ?? 0) - (b.id ?? 0);
}

function leadingBatch(rows: QueuedWrite[]): QueuedWrite[] {
  const [first] = rows;
  if (!first.batch) return [first];
  let end = 1;
  while (end < rows.length && rows[end].batch === first.batch && !rows[end].stuck) end++;
  return rows.slice(0, end);
}

export class Outbox {
  private status: SyncStatus;
  private readonly listeners = new Set<() => void>();
  private readonly refusalListeners = new Set<(refusal: Refusal) => void>();
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = MIN_BACKOFF_MS;
  private uncommitted = 0;
  private readonly waiters = new Map<string, Waiter>();
  private claimed = 0;
  private readonly stopping = new AbortController();
  private readonly channel: ChannelLike | null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly lock: (name: string, run: () => Promise<void>) => Promise<void>;
  private readonly answerDeadlineMs: number;

  constructor(private readonly deps: OutboxDeps) {
    this.fetchImpl = deps.fetch ?? ((...args) => fetch(...args));
    this.now = deps.now ?? Date.now;
    this.lock = deps.lock ?? defaultLock;
    this.answerDeadlineMs = deps.answerDeadlineMs ?? ANSWER_DEADLINE_MS;
    this.channel = deps.channel === undefined ? defaultChannel(deps.userId) : deps.channel;
    this.status = {
      online: deps.isOnline(),
      pending: 0,
      sending: 0,
      state: "idle",
      blockedReason: null,
      heldUntil: null,
      nextRetryAt: null,
      lastError: null,
    };
    if (this.channel) {
      this.channel.onmessage = (event) => this.onChannelMessage(event.data as ChannelMessage);
    }
  }

  async start(): Promise<void> {
    const rows = await this.list();
    await this.recount();
    if (this.holdIfOvertaken(rows)) return;
    if (rows.some((w) => w.stuck)) this.update({ state: "blocked", blockedReason: "stuck" });
    this.kick();
  }

  stop(): void {
    this.stopping.abort();
    this.releaseWaiters();
    this.clearRetry();
    this.channel?.close();
    this.listeners.clear();
    this.refusalListeners.clear();
  }

  private get stopped(): boolean {
    return this.stopping.signal.aborted;
  }

  getStatus = (): SyncStatus => this.status;

  pendingCount(): number {
    return this.status.pending;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  subscribeRefusals(listener: (refusal: Refusal) => void): () => void {
    this.refusalListeners.add(listener);
    return () => void this.refusalListeners.delete(listener);
  }

  canSendNow(): boolean {
    if (!this.status.online || this.status.state === "blocked") return false;
    return this.status.pending + this.uncommitted - this.liveCount() <= 0;
  }

  async list(): Promise<QueuedWrite[]> {
    const rows = await this.deps.db.getAll<QueuedWrite>(OUTBOX_STORE);
    return rows.sort(byReplayOrder);
  }

  async enqueueBatch(writes: NewWrite[], order: number): Promise<void> {
    await this.store(writes, order);
    this.broadcast({ type: "changed" });
    this.kick();
  }

  async send(writes: NewWrite[], order: number): Promise<Promise<SendAnswer>[]> {
    const answers = writes.map(
      ({ key }) =>
        new Promise<SendAnswer>((resolve) => {
          const deadline = setTimeout(() => this.stopWaiting(key), this.answerDeadlineMs);
          this.waiters.set(key, { resolve, deadline });
        })
    );
    this.update({ sending: this.liveCount() });
    try {
      await this.store(writes, order);
    } catch (error) {
      for (const { key } of writes) {
        clearTimeout(this.waiters.get(key)?.deadline);
        this.waiters.delete(key);
      }
      this.update({ sending: this.liveCount() });
      throw error;
    }
    this.kick();
    if (!this.flushing) this.releaseWaiters();
    return answers;
  }

  private async store(writes: NewWrite[], order: number): Promise<void> {
    const batch = writes.length > 1 ? crypto.randomUUID() : undefined;
    const rows: QueuedWrite[] = writes.map(({ request, key }) => ({
      v: 1,
      method: request.method,
      path: request.path,
      body: request.body,
      label: request.label,
      order,
      key,
      createdAt: this.now(),
      attempts: 0,
      stuck: false,
      lastError: null,
      ...(batch && { batch }),
    }));
    this.trackUncommitted(rows.length);
    try {
      await this.deps.db.addAll(OUTBOX_STORE, rows);
    } catch (error) {
      this.onStorageError(error);
      throw error;
    } finally {
      this.trackUncommitted(-rows.length);
    }
    this.update({ pending: this.status.pending + rows.length });
  }

  setOnline(online: boolean): void {
    this.update({ online });
    if (online) {
      this.backoffMs = MIN_BACKOFF_MS;
      this.kick();
    }
  }

  kick(): void {
    if (this.stopped) return;
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    if (!this.status.online || this.status.pending === 0) return;
    if (this.status.state === "blocked") return;
    this.clearRetry();
    this.update({ state: "syncing", nextRetryAt: null });
    this.flushing = this.lock(`cadence-outbox:${this.deps.userId}`, () => this.drain())
      .catch((error: unknown) => this.onStorageError(error))
      .finally(() => {
        this.flushing = null;
        if (this.status.state === "syncing") this.update({ state: "idle" });
        if (this.flushAgain) {
          this.flushAgain = false;
          this.kick();
        }
        if (!this.flushing) this.releaseWaiters();
      });
  }

  whenSettled = async (): Promise<void> => {
    while (this.status.state === "syncing" && this.flushing) await this.flushing;
  };

  async retry(): Promise<void> {
    try {
      const rows = await this.list();
      for (const row of rows.filter((w) => w.stuck)) {
        await this.deps.db.put(OUTBOX_STORE, { ...row, stuck: false, attempts: 0 });
      }
    } catch (error) {
      this.onStorageError(error);
      return;
    }
    this.backoffMs = MIN_BACKOFF_MS;
    this.update({ state: "idle", blockedReason: null, lastError: null });
    this.kick();
  }

  sendHeld(): void {
    forgetSentDirectly(this.deps.userId);
    this.broadcast({ type: "changed" });
    this.release();
  }

  async discardHeld(): Promise<void> {
    const { heldUntil } = this.status;
    if (heldUntil === null) return;
    try {
      for (const row of await this.list()) {
        if (row.createdAt > heldUntil || row.id === undefined) continue;
        await this.deps.db.delete(OUTBOX_STORE, row.id);
      }
      forgetSentDirectly(this.deps.userId);
      await this.recount();
    } catch (error) {
      this.onStorageError(error);
      return;
    }
    if (this.stopped) return;
    this.broadcast({ type: "changed" });
    this.deps.onDrained();
    this.release();
  }

  private holdIfOvertaken(rows: QueuedWrite[]): boolean {
    const heldUntil = sentDirectlyAt(this.deps.userId);
    if (heldUntil === null) return false;
    if (!rows.some((row) => row.createdAt <= heldUntil)) {
      forgetSentDirectly(this.deps.userId);
      return false;
    }
    this.clearRetry();
    this.update({
      state: "blocked",
      blockedReason: "held",
      heldUntil,
      nextRetryAt: null,
      lastError: null,
    });
    return true;
  }

  private release(): void {
    if (this.status.blockedReason === "held") {
      this.update({ state: "idle", blockedReason: null, heldUntil: null });
    }
    this.kick();
  }

  async discard(id: number): Promise<void> {
    let rows: QueuedWrite[];
    try {
      await this.deps.db.delete(OUTBOX_STORE, id);
      await this.recount();
      rows = await this.list();
    } catch (error) {
      this.onStorageError(error);
      return;
    }
    if (this.stopped) return;
    this.broadcast({ type: "changed" });
    const { blockedReason } = this.status;
    const unblocked =
      (blockedReason === "stuck" && !rows.some((w) => w.stuck)) ||
      (blockedReason === "held" && !this.holdIfOvertaken(rows));
    if (unblocked) {
      this.update({ state: "idle", blockedReason: null, heldUntil: null, lastError: null });
      this.deps.onDrained();
    }
    this.kick();
  }

  private async drain(): Promise<void> {
    let sentAny = false;
    let sentQueued = false;
    while (!this.stopped) {
      if (!this.deps.isOnline()) break;
      const rows = await this.list();
      const next = rows[0];
      if (this.stopped || !next || this.holdIfOvertaken(rows)) break;
      if (next.stuck) {
        this.update({ state: "blocked", blockedReason: "stuck", lastError: next.lastError });
        break;
      }
      const group = leadingBatch(rows);
      const outcomes = await Promise.all(
        group.map((write) =>
          performWrite(write, {
            account: this.deps.userId,
            fetch: this.fetchImpl,
            signal: this.stopping.signal,
          })
        )
      );
      let stop = false;
      for (const [i, write] of group.entries()) {
        if (this.stopped) return;
        const awaited = this.waiters.has(write.key);
        if ((await this.settle(write, outcomes[i])) === "stop") {
          stop = true;
        } else {
          sentAny = true;
          if (!awaited) sentQueued = true;
        }
      }
      if (stop) break;
    }
    await this.recount();
    if (this.stopped) return;
    if (sentAny) this.broadcast({ type: "changed" });
    if (sentQueued && this.status.pending === 0) {
      this.deps.onDrained();
      this.broadcast({ type: "drained" });
    }
  }

  private async settle(write: QueuedWrite, outcome: WriteOutcome): Promise<"next" | "stop"> {
    const answer = this.takeWaiter(write.key);
    try {
      return await this.record(write, outcome, answer);
    } finally {
      answer?.({ kind: "queued" });
    }
  }

  private async record(
    write: QueuedWrite,
    outcome: WriteOutcome,
    answer: ((answer: SendAnswer) => void) | undefined
  ): Promise<"next" | "stop"> {
    switch (outcome.kind) {
      case "ok":
        await this.remove(write);
        this.backoffMs = MIN_BACKOFF_MS;
        answer?.(outcome);
        return "next";
      case "refused":
        await this.remove(write);
        if (answer) {
          answer(outcome);
          return "next";
        }
        if (outcome.code !== WRITE_ERROR_CODES.idConflict) {
          const refusal: Refusal = {
            write,
            status: outcome.status,
            message: outcome.message,
            code: outcome.code,
            body: outcome.body,
          };
          for (const listener of this.refusalListeners) listener(refusal);
        }
        return "next";
      case "unauthorized":
        if (answer) {
          await this.remove(write);
          answer(outcome);
        } else {
          this.update({ state: "blocked", blockedReason: "auth", lastError: outcome.message });
        }
        if (!this.stopped) this.deps.onUnauthorized();
        return "stop";
      case "rate-limited":
        if (answer) {
          await this.remove(write);
          answer(outcome);
        }
        this.scheduleRetry(outcome.retryAfterMs, outcome.message);
        return "stop";
      case "in-progress":
        this.scheduleRetry(1_000, null);
        return "stop";
      case "other-account":
        this.scheduleRetry(this.nextBackoff(), null);
        this.deps.onOtherAccount();
        return "stop";
      case "network":
        this.scheduleRetry(this.nextBackoff(), "Can't reach Cadence");
        return "stop";
      case "server-error": {
        if (answer) {
          await this.remove(write);
          answer(outcome);
          return "next";
        }
        const attempts = write.attempts + 1;
        const stuck = attempts >= MAX_SERVER_ERROR_ATTEMPTS;
        await this.deps.db.put(OUTBOX_STORE, {
          ...write,
          attempts,
          stuck,
          lastError: outcome.message,
        });
        if (stuck) {
          this.update({ state: "blocked", blockedReason: "stuck", lastError: outcome.message });
        } else {
          this.scheduleRetry(this.nextBackoff(), outcome.message);
        }
        return "stop";
      }
    }
  }

  private liveCount(): number {
    return this.waiters.size + this.claimed;
  }

  private takeWaiter(key: string): ((answer: SendAnswer) => void) | undefined {
    const waiter = this.waiters.get(key);
    if (!waiter) return undefined;
    clearTimeout(waiter.deadline);
    this.waiters.delete(key);
    this.claimed++;
    let answered = false;
    return (answer) => {
      if (answered) return;
      answered = true;
      this.claimed--;
      this.update({ sending: this.liveCount() });
      waiter.resolve(this.stopped ? { kind: "queued" } : answer);
    };
  }

  private stopWaiting(key: string): void {
    const waiter = this.waiters.get(key);
    if (!waiter) return;
    this.waiters.delete(key);
    this.update({ sending: this.liveCount() });
    waiter.resolve({ kind: "queued" });
    this.broadcast({ type: "changed" });
  }

  private releaseWaiters(): void {
    if (this.waiters.size === 0) return;
    for (const waiter of this.waiters.values()) {
      clearTimeout(waiter.deadline);
      waiter.resolve({ kind: "queued" });
    }
    this.waiters.clear();
    this.update({ sending: this.liveCount() });
    this.broadcast({ type: "changed" });
  }

  private async remove(write: QueuedWrite): Promise<void> {
    if (write.id !== undefined) await this.deps.db.delete(OUTBOX_STORE, write.id);
    this.update({ pending: Math.max(0, this.status.pending - 1) });
  }

  private nextBackoff(): number {
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
    return delay;
  }

  private onStorageError(error: unknown): void {
    if (this.stopped) return;
    console.error("[offline] couldn't read or update the changes saved on this device", error);
    this.deps.onStorageFailed(error);
  }

  private scheduleRetry(delayMs: number, lastError: string | null): void {
    if (this.stopped) return;
    if (this.status.state === "blocked") return;
    this.clearRetry();
    this.update({ state: "waiting", nextRetryAt: this.now() + delayMs, lastError });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.status.state === "waiting") this.update({ state: "idle", nextRetryAt: null });
      this.kick();
    }, delayMs);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private async recount(): Promise<void> {
    if (this.stopped) return;
    const pending = await this.deps.db.count(OUTBOX_STORE);
    this.update({ pending });
  }

  private onChannelMessage(message: ChannelMessage): void {
    if (message.type === "drained") this.deps.onDrained();
    this.recount().then(
      () => {
        if (sentDirectlyAt(this.deps.userId) === null) this.release();
        else this.kick();
      },
      (error: unknown) => this.onStorageError(error)
    );
  }

  private broadcast(message: ChannelMessage): void {
    if (this.stopped) return;
    this.channel?.postMessage(message);
  }

  private trackUncommitted(delta: number): void {
    const before = this.uncommitted;
    this.uncommitted += delta;
    if (typeof window === "undefined") return;
    if (before === 0 && this.uncommitted > 0)
      window.addEventListener("beforeunload", preventUnload);
    if (before > 0 && this.uncommitted === 0)
      window.removeEventListener("beforeunload", preventUnload);
  }

  private update(patch: Partial<SyncStatus>): void {
    const next = { ...this.status, ...patch };
    const changed = (Object.keys(patch) as (keyof SyncStatus)[]).some(
      (k) => next[k] !== this.status[k]
    );
    if (!changed) return;
    this.status = next;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function preventUnload(event: BeforeUnloadEvent): void {
  event.preventDefault();
}
