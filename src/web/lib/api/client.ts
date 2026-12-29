import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";

import { accountHeaders, accountInUse, reportOtherAccount } from "../offline/account";
import { WRITE_TIMEOUT_MS } from "../offline/perform-write";
import { awaitReadBarrier } from "../offline/read-barrier";
import { countDirectWrite, queueHadItsTurn } from "./client-writes";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public body?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const OFFLINE_MESSAGE = "You're offline — this needs a connection.";

export class OfflineError extends ApiError {
  constructor() {
    super(0, OFFLINE_MESSAGE);
    this.name = "OfflineError";
  }
}

export interface ErrorBody {
  error?: string;
  code?: string;
  retryAfter?: number;
}

export function apiErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}

let onUnauthorized: (() => void) | null = null;

export function setOnUnauthorized(handler: (() => void) | null) {
  onUnauthorized = handler;
}

export function notifyUnauthorized(): void {
  onUnauthorized?.();
}

export function assertStillFor(account: string | null): void {
  if (accountInUse() === account) return;
  throw new ApiError(
    409,
    "This tab has switched to a different account",
    WRITE_ERROR_CODES.accountMismatch
  );
}

export const POLL_TIME_LIMIT_MS = 20_000;

export interface ApiOptions extends RequestInit {
  timeLimitMs?: number;
}

export function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { timeLimitMs, ...init } = options;
  const account = accountInUse();
  if ((init.method ?? "GET") === "GET") {
    const read = async (signal = init.signal) => {
      await awaitReadBarrier();
      return request<T>(path, { ...init, signal }, account);
    };
    return timeLimitMs === undefined ? read() : withinTimeLimit(timeLimitMs, init.signal, read);
  }
  return countDirectWrite(async () => {
    await queueHadItsTurn();
    return withinTimeLimit(timeLimitMs ?? timeLimitFor(init.body), init.signal, (signal) =>
      request<T>(path, { ...init, signal }, account)
    );
  });
}

const SLOWEST_UPLOAD_BYTES_PER_MS = 20;

function timeLimitFor(body: RequestInit["body"]): number {
  if (!(body instanceof FormData)) return WRITE_TIMEOUT_MS;
  const bytes = [...body.values()].reduce(
    (total, value) => total + (typeof value === "string" ? value.length : value.size),
    0
  );
  return WRITE_TIMEOUT_MS + bytes / SLOWEST_UPLOAD_BYTES_PER_MS;
}

function withinTimeLimit<T>(
  timeLimitMs: number,
  cancelled: RequestInit["signal"],
  send: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const abort = new AbortController();
  const cancel = () => abort.abort(cancelled?.reason);
  if (cancelled?.aborted) cancel();
  cancelled?.addEventListener("abort", cancel);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new OfflineError());
      abort.abort();
    }, timeLimitMs);
    send(abort.signal)
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer);
        cancelled?.removeEventListener("abort", cancel);
      });
  });
}

async function request<T>(path: string, options: RequestInit, account: string | null): Promise<T> {
  const isFormData = options.body instanceof FormData;
  assertStillFor(account);
  options.signal?.throwIfAborted();
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      credentials: "include",
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...accountHeaders(account),
        ...options.headers,
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new OfflineError();
  }

  assertStillFor(account);

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ErrorBody;
    if (res.status === 401) {
      notifyUnauthorized();
    }
    if (body.code === WRITE_ERROR_CODES.accountMismatch) reportOtherAccount();
    throw new ApiError(res.status, body.error ?? res.statusText, body.code, body);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json()) as T;
  assertStillFor(account);
  return data;
}

function serializeBody(body: unknown): BodyInit {
  return body instanceof FormData ? body : JSON.stringify(body);
}

api.get = <T>(path: string, options?: ApiOptions) => api<T>(path, options);
api.post = <T>(path: string, body: unknown, options?: ApiOptions) =>
  api<T>(path, { method: "POST", body: serializeBody(body), ...options });
api.put = <T>(path: string, body: unknown, options?: ApiOptions) =>
  api<T>(path, { method: "PUT", body: serializeBody(body), ...options });
api.patch = <T>(path: string, body: unknown, options?: ApiOptions) =>
  api<T>(path, { method: "PATCH", body: serializeBody(body), ...options });
api.delete = <T>(path: string, options?: ApiOptions) =>
  api<T>(path, { method: "DELETE", ...options });
