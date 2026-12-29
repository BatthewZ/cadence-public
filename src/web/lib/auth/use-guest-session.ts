import { useState } from "react";

import { useSession } from "./auth-client";

export function useGuestSession() {
  const { data: session, isPending } = useSession();

  const [hasResolvedOnce, setHasResolvedOnce] = useState(false);
  if (!isPending && !hasResolvedOnce) {
    setHasResolvedOnce(true);
  }

  return {
    session,
    showInitialLoader: isPending && !hasResolvedOnce,
  };
}
