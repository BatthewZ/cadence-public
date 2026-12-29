import { type QueryKey, useQuery } from "@tanstack/react-query";

import { api, POLL_TIME_LIMIT_MS } from "@/web/lib/api/client";
import { jitteredInterval } from "@/web/lib/poll-interval";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

// Not under 2_000: updatedAt holds whole seconds and is set before the row is saved.
const CHANGE_SETTLES_MS = 3_000;

export interface Watched {
  timestamp: string;
  count?: string;
  reload: QueryKey[];
}

interface FreshnessReply {
  freshness: Record<string, number | null | undefined>;
}

interface Seen {
  timestamp: number | null;
  count: number | null | undefined;
  recheckAt: number | null;
}

type AllSeen = Partial<Record<string, Seen>>;

function look(
  { freshness }: FreshnessReply,
  { timestamp: name, count: countName }: Watched,
  before: Seen | undefined
): { seen: Seen; hasChanged: boolean; isRecheckDue: boolean } {
  const timestamp = freshness[name] ?? null;
  const count = countName ? freshness[countName] : undefined;
  const recheckAfterThis = Date.now() + CHANGE_SETTLES_MS;
  if (!before) {
    const seen = { timestamp, count, recheckAt: recheckAfterThis };
    return { seen, hasChanged: false, isRecheckDue: false };
  }

  const hasChanged =
    (timestamp !== null && timestamp !== before.timestamp) || count !== before.count;
  const recheckAt = hasChanged ? recheckAfterThis : before.recheckAt;
  const isRecheckDue = recheckAt !== null && Date.now() >= recheckAt;
  return {
    seen: { timestamp, count, recheckAt: isRecheckDue ? null : recheckAt },
    hasChanged,
    isRecheckDue,
  };
}

interface FreshnessPoll {
  queryKey: QueryKey;
  path: string;
  intervalMs: number;
  enabled: boolean;
  watch: Watched[];
}

export function useFreshnessPoll({
  queryKey,
  path,
  intervalMs,
  enabled,
  watch,
}: FreshnessPoll): void {
  useQuery({
    queryKey,
    queryFn: async ({ client }): Promise<AllSeen> => {
      const reply = await api.get<FreshnessReply>(path, { timeLimitMs: POLL_TIME_LIMIT_MS });
      const before = client.getQueryData<AllSeen>(queryKey);
      const looks = watch.map((watched) => ({
        watched,
        ...look(reply, watched, before?.[watched.timestamp]),
      }));
      remoteRefreshFor(client).refreshAndRetryFailed(
        looks.flatMap(({ hasChanged, watched }) => (hasChanged ? watched.reload : [])),
        looks.flatMap(({ isRecheckDue, watched }) => (isRecheckDue ? watched.reload : []))
      );
      return Object.fromEntries(looks.map(({ watched, seen }) => [watched.timestamp, seen]));
    },
    enabled,
    refetchInterval: enabled ? jitteredInterval(intervalMs) : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    notifyOnChangeProps: [],
  });
}
