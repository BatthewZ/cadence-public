import { createAuthClient } from "better-auth/react";
import { useEffect, useState } from "react";

import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import {
  accountHeaders,
  accountInUse,
  onOtherAccount,
  reportOtherAccount,
} from "@/web/lib/offline/account";
import { endOtherAccount, stopOfflineRuntime } from "@/web/lib/offline/runtime";

import { clearCachedSession, readCachedSession, writeCachedSession } from "./session-cache";

const SESSION_LOOKUP_PATH = "/get-session";
const SESSION_RECHECK_INTERVAL_MS = 1_000;

const authClient = createAuthClient({
  baseURL: window.location.origin,
  fetchOptions: {
    onRequest: ({ url, headers }) => {
      if (new URL(url, window.location.origin).pathname.endsWith(SESSION_LOOKUP_PATH)) return;
      for (const [name, value] of Object.entries(accountHeaders(accountInUse()))) {
        headers.set(name, value);
      }
    },
    onError: ({ error }) => {
      if (error.code === WRITE_ERROR_CODES.accountMismatch) reportOtherAccount();
    },
  },
});

let lastRecheckAt = -Infinity;
let nextRecheck: ReturnType<typeof setTimeout> | null = null;

onOtherAccount(() => {
  nextRecheck ??= setTimeout(
    () => {
      nextRecheck = null;
      lastRecheckAt = performance.now();
      authClient.$store.notify("$sessionSignal");
    },
    Math.max(0, lastRecheckAt + SESSION_RECHECK_INTERVAL_MS - performance.now())
  );
});

type AuthSession = typeof authClient.$Infer.Session;
type SessionResult = ReturnType<typeof authClient.useSession>;
interface WritableSession {
  get: () => SessionResult;
  set: (session: SessionResult) => void;
}

export const SESSION_FALLBACK_MS = 3_000;

function errorStatus(error: NonNullable<SessionResult["error"]>): number | undefined {
  return (error as { status?: number }).status;
}

function isConnectionFailure(error: SessionResult["error"]): boolean {
  if (!error) return false;
  const status = errorStatus(error);
  return status === undefined || status === 0 || status >= 500;
}

export function useSession(): SessionResult {
  const result = authClient.useSession();
  const { data, error, isPending } = result;
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(isPending), isPending ? SESSION_FALLBACK_MS : 0);
    return () => clearTimeout(timer);
  }, [isPending]);

  useEffect(() => {
    if (data) {
      writeCachedSession(data);
      endOtherAccount(data.user.id);
    } else if (!isPending && (!error || errorStatus(error) === 401)) {
      clearCachedSession();
      stopOfflineRuntime();
    }
  }, [data, error, isPending]);

  if (data) return result;
  const unreachable =
    isConnectionFailure(error) ||
    (isPending && (slow || (typeof navigator !== "undefined" && !navigator.onLine)));
  if (!unreachable) return result;
  const cached = readCachedSession<AuthSession>();
  if (!cached) return result;
  return { ...result, data: cached, error: null, isPending: false };
}

// Not left to the next lookup: until it answers, the guards take the old session for a live one.
export function forgetSession(): void {
  const session = authClient.$store.atoms.session as WritableSession;
  session.set({ ...session.get(), data: null, error: null, isPending: false });
}

export const {
  signIn,
  signUp,
  signOut,
  updateUser,
  changePassword,
  deleteUser,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  requestPasswordReset,
  resetPassword,
} = authClient;
