import {
  type Query,
  type QueryCacheNotifyEvent,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { ApiError } from "@/web/lib/api/client";
import { deviceChanges, watchForChanges } from "@/web/lib/api/client-writes";
import { followActiveOutbox } from "@/web/lib/offline/hooks";
import { activeOutbox } from "@/web/lib/offline/runtime";

const RELOAD_TIME_LIMIT_MS = 2 * 60_000;
const GONE_OR_FORBIDDEN = [403, 404, 410];

interface Load {
  asked: number;
  isOvertaken: () => boolean;
  startedAt: number;
}

interface Debt {
  asked: number;
  load: Load | null;
  waitsForPoll: boolean;
  isKnownChange: boolean;
}

export interface RemoteRefresher {
  refresh: (...queryKeys: QueryKey[]) => void;
  refreshAndRetryFailed: (changed: QueryKey[], perhapsChanged?: QueryKey[]) => void;
}

function isQueueBusy(): boolean {
  const outbox = activeOutbox();
  return outbox !== null && (outbox.pendingCount() !== 0 || outbox.getStatus().sending > 0);
}

const hasUnsettledWrites = () => deviceChanges.inProgress() > 0 || isQueueBusy();

const isAnswer = (error: unknown) =>
  error instanceof ApiError && GONE_OR_FORBIDDEN.includes(error.status);

const startLoad = ({ asked }: Debt): Load => ({
  asked,
  isOvertaken: watchForChanges(isQueueBusy),
  startedAt: Date.now(),
});

class RemoteRefresh implements RemoteRefresher {
  private readonly debts = new Map<Query, Debt>();

  constructor(private readonly qc: QueryClient) {
    followActiveOutbox((outbox) => outbox.subscribe(this.sync), this.sync);
    deviceChanges.subscribe(this.sync);
    qc.getQueryCache().subscribe(this.onQueryEvent);
  }

  refresh = (...queryKeys: QueryKey[]): void => {
    this.owe(queryKeys);
    this.sync();
  };

  refreshAndRetryFailed = (changed: QueryKey[], perhapsChanged: QueryKey[] = []): void => {
    for (const debt of this.debts.values()) {
      debt.waitsForPoll = false;
      if (debt.load && Date.now() - debt.load.startedAt > RELOAD_TIME_LIMIT_MS) debt.load = null;
    }
    this.owe(perhapsChanged, false);
    this.owe(changed);
    this.sync();
  };

  private owe(queryKeys: QueryKey[], isKnownChange = true): void {
    const cache = this.qc.getQueryCache();
    for (const query of queryKeys.flatMap((queryKey) => cache.findAll({ queryKey }))) {
      const debt = this.debts.get(query);
      this.debts.set(query, {
        asked: (debt?.asked ?? 0) + 1,
        load: debt?.load ?? null,
        waitsForPoll: false,
        isKnownChange: isKnownChange || (debt?.isKnownChange ?? false),
      });
    }
  }

  private readonly sync = (): void => {
    this.dropOvertakenLoads();
    if (!hasUnsettledWrites()) this.reloadDue();
  };

  private dropOvertakenLoads(): void {
    const overtaken = new Set<Query>();
    for (const [query, debt] of this.debts) {
      if (!debt.load || !debt.load.isOvertaken()) continue;
      debt.load = null;
      // Not every query: one cancelled before its first data stays pending forever.
      if (query.state.data !== undefined) overtaken.add(query);
    }
    if (overtaken.size === 0) return;
    void this.qc.cancelQueries({ predicate: (query) => overtaken.has(query) });
  }

  private reloadDue(): void {
    const due = new Set<Query>();
    for (const [query, debt] of this.debts) {
      if (debt.load || debt.waitsForPoll) continue;
      if (!query.isActive() && query.state.isInvalidated) continue;
      due.add(query);
    }
    if (due.size === 0) return;
    void this.qc.invalidateQueries({ predicate: (query) => due.has(query) });
  }

  private readonly onQueryEvent = (event: QueryCacheNotifyEvent): void => {
    const query = event.query as Query;
    const debt = this.debts.get(query);
    if (!debt) return;
    if (event.type === "removed") this.debts.delete(query);
    if (event.type !== "updated") return;
    switch (event.action.type) {
      case "fetch":
        debt.load = startLoad(debt);
        break;
      case "success":
        if (!event.action.manual) this.onAnswer(query, debt);
        break;
      case "error":
        if (isAnswer(event.action.error)) this.onAnswer(query, debt);
        else this.onNoAnswer(query, debt);
        break;
      case "setState":
        if (debt.load && query.state.fetchStatus === "idle") this.onNoAnswer(query, debt);
        break;
    }
  };

  private onAnswer(query: Query, debt: Debt): void {
    const { load } = debt;
    debt.load = null;
    if (load && load.asked === debt.asked && !load.isOvertaken()) this.debts.delete(query);
    else queueMicrotask(this.sync);
  }

  private onNoAnswer(query: Query, debt: Debt): void {
    if (!debt.isKnownChange) {
      this.debts.delete(query);
      return;
    }
    debt.load = null;
    debt.waitsForPoll = true;
  }
}

const refreshers = new WeakMap<QueryClient, RemoteRefresh>();

export function remoteRefreshFor(qc: QueryClient): RemoteRefresher {
  const existing = refreshers.get(qc);
  if (existing) return existing;
  const created = new RemoteRefresh(qc);
  refreshers.set(qc, created);
  return created;
}
