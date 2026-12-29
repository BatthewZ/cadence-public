import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import { Center } from "@/web/components/layout/Center";
import { Spinner } from "@/web/components/ui/Spinner";

import { isRuntimeReady, startOfflineRuntime } from "./runtime";

interface OfflineProviderProps {
  userId: string;
  children: ReactNode;
}

export function OfflineProvider({ userId, children }: OfflineProviderProps) {
  return (
    <AccountRuntime key={userId} userId={userId}>
      {children}
    </AccountRuntime>
  );
}

function AccountRuntime({ userId, children }: OfflineProviderProps) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(() => isRuntimeReady(userId));

  useEffect(() => {
    let cancelled = false;
    void startOfflineRuntime(userId, queryClient).finally(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient]);

  if (!ready) {
    return (
      <Center className="min-h-screen">
        <Spinner size="lg" />
      </Center>
    );
  }
  return <>{children}</>;
}
