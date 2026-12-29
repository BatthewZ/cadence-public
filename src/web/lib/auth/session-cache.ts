const KEY = "cadence:session";

export interface CachedSessionData<S> {
  data: S;
  expiresAt: number;
}

interface SessionShape {
  user: { id: string };
  session: { expiresAt: Date | string; token?: string };
}

export function readCachedSession<S extends SessionShape>(now = Date.now()): S | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedSessionData<S>;
    return cached.expiresAt > now ? cached.data : null;
  } catch {
    return null;
  }
}

export function writeCachedSession<S extends SessionShape>(data: S): void {
  const expiresAt = new Date(data.session.expiresAt).getTime();
  if (!Number.isFinite(expiresAt)) return;
  const stored: CachedSessionData<S> = {
    data: { ...data, session: { ...data.session, token: "" } },
    expiresAt,
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    // Safari private mode and full storage throw; offline start-up is then unavailable.
  }
}

export function clearCachedSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Safari private mode throws.
  }
}
