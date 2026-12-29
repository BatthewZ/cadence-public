import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { forgetTaskDrafts } from "@/web/components/task/detail/task-drafts";
import { STORAGE_KEY } from "@/web/hooks/use-theme";
import { deviceChanges } from "@/web/lib/api/client-writes";
import { forgetSession, signOut, useSession } from "@/web/lib/auth/auth-client";
import { clearCachedSession } from "@/web/lib/auth/session-cache";
import { pendingWriteCount, wipeOfflineData } from "@/web/lib/offline/runtime";

import { useOnlineOnly } from "./use-online-only";

export const SIGN_OUT_NEEDS_CONNECTION = "Sign out needs a connection";

export async function forgetThisDevice(userId: string, queryClient: QueryClient): Promise<void> {
  try {
    await wipeOfflineData(userId);
  } catch (err) {
    console.error("[offline] couldn't delete this device's saved data", err);
  }
  clearCachedSession();
  forgetTaskDrafts();
  queryClient.clear();
  forgetSession();
}

export type UnsyncedChanges = number | "unknown";

export interface SignOutFlow {
  request: () => void;
  confirming: UnsyncedChanges | null;
  confirm: () => void;
  cancel: () => void;
  signingOut: boolean;
  disabled: boolean;
  title: string | undefined;
}

export function useSignOut(onSignedOut: () => void): SignOutFlow {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user.id;
  const { online, title } = useOnlineOnly(SIGN_OUT_NEEDS_CONNECTION);
  const [confirming, setConfirming] = useState<UnsyncedChanges | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const signOutNow = useCallback(async () => {
    setConfirming(null);
    setSigningOut(true);
    try {
      const { error } = await signOut();
      if (error) {
        setSigningOut(false);
        return;
      }
    } catch {
      setSigningOut(false);
      return;
    }
    if (userId) await forgetThisDevice(userId, queryClient);
    else {
      forgetTaskDrafts();
      queryClient.clear();
    }
    document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // localStorage throws in private browsing.
    }
    onSignedOut();
  }, [onSignedOut, queryClient, userId]);

  const request = useCallback(() => {
    if (!online) return;
    const isSaving = deviceChanges.inProgress() > 0;
    const unsynced = isSaving ? "unknown" : (pendingWriteCount() ?? "unknown");
    if (unsynced === 0) void signOutNow();
    else setConfirming(unsynced);
  }, [online, signOutNow]);

  return {
    request,
    confirming,
    confirm: () => void signOutNow(),
    cancel: () => setConfirming(null),
    signingOut,
    disabled: !online || signingOut,
    title,
  };
}
