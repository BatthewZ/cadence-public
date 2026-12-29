import type { OfflineError } from "@/web/lib/api/client";
import { useOnline } from "@/web/lib/offline/hooks";

export const NEEDS_CONNECTION_HINT = "Needs a connection";

export interface OnlineOnly {
  online: boolean;
  disabled: boolean;
  title: string | undefined;
}

export function useOnlineOnly(hint: string = NEEDS_CONNECTION_HINT): OnlineOnly {
  const online = useOnline();
  return { online, disabled: !online, title: online ? undefined : hint };
}

export type LoadStatus = "loading" | "failed" | "offline" | "ready";

export function loadStatus({
  data,
  isPaused,
  isError,
}: {
  data: unknown;
  isPaused: boolean;
  isError: boolean;
}): LoadStatus {
  if (data !== undefined) return "ready";
  if (isPaused) return "offline";
  return isError ? "failed" : "loading";
}

function isOfflineError(error: unknown): error is OfflineError {
  return error instanceof Error && error.name === "OfflineError";
}

export function isUnavailableOffline(query: {
  data: unknown;
  fetchStatus: string;
  error: unknown;
}): boolean {
  return (
    query.data === undefined && (query.fetchStatus === "paused" || isOfflineError(query.error))
  );
}
