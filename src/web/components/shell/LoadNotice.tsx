import { useState } from "react";

import type { LoadStatus } from "@/web/components/sync/use-online-only";
import { Alert } from "@/web/components/ui/Alert";
import { Button } from "@/web/components/ui/Button";
import { cn } from "@/web/util/style/style";

interface LoadState {
  status: LoadStatus;
  retry: () => void;
  className?: string;
}

export function LoadNotice({
  status,
  retry,
  failed,
  offline,
  className,
}: LoadState & { failed: string; offline: string }) {
  const [hasFailed, setHasFailed] = useState(false);
  if (status === "failed" && !hasFailed) setHasFailed(true);

  if (status === "offline") {
    return (
      <Alert variant="info" className={className}>
        {offline}
      </Alert>
    );
  }
  const isRetrying = hasFailed && status === "loading";
  if (status !== "failed" && !isRetrying) return null;
  return (
    <Alert variant="warning" className={cn("items-center", className)}>
      <span className="min-w-0 flex-1">{failed}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={isRetrying}
        className="aria-disabled:cursor-wait aria-disabled:opacity-50"
        onClick={isRetrying ? undefined : retry}
      >
        {isRetrying ? "Retrying…" : "Retry"}
      </Button>
    </Alert>
  );
}

export function ListNotice({ what, ...state }: LoadState & { what: string }) {
  return (
    <LoadNotice
      {...state}
      failed={`${what} didn’t load.`}
      offline={`${what} aren’t saved on this device. They’ll load when you’re back online.`}
    />
  );
}
