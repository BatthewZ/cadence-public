import { IDEMPOTENCY_KEY_HEADER, WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import type { ErrorBody } from "@/web/lib/api/client";

import { accountHeaders } from "./account";

export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

export interface WriteRequest {
  method: WriteMethod;
  path: string;
  body?: unknown;
  label: string;
}

export interface QueuedWrite extends WriteRequest {
  v: 1;
  id?: number;
  order: number;
  key: string;
  createdAt: number;
  attempts: number;
  stuck: boolean;
  lastError: string | null;
  batch?: string;
}

export type WriteOutcome =
  | { kind: "ok"; status: number; data: unknown }
  | { kind: "network" }
  | { kind: "unauthorized"; message: string }
  | { kind: "rate-limited"; retryAfterMs: number; message: string }
  | { kind: "in-progress" }
  | { kind: "other-account" }
  | { kind: "server-error"; status: number; message: string }
  | { kind: "refused"; status: number; message: string; code?: string; body: unknown };

const DEFAULT_RETRY_AFTER_MS = 5_000;

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text().catch(() => "");
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function retryAfterMs(res: Response, body: ErrorBody): number {
  const header = Number(res.headers.get("Retry-After"));
  const seconds = Number.isFinite(header) && header > 0 ? header : body.retryAfter;
  return seconds && seconds > 0 ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS;
}

export const WRITE_TIMEOUT_MS = 20_000;

export interface WriteContext {
  account: string;
  fetch: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function performWrite(
  write: Pick<QueuedWrite, "method" | "path" | "body" | "key">,
  { account, fetch, signal, timeoutMs = WRITE_TIMEOUT_MS }: WriteContext
): Promise<WriteOutcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const giveUp = () => {
    clearTimeout(timer);
    abort.abort();
  };
  signal?.addEventListener("abort", giveUp);
  let res: Response;
  let data: unknown;
  try {
    res = await fetch(write.path, {
      method: write.method,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        [IDEMPOTENCY_KEY_HEADER]: write.key,
        ...accountHeaders(account),
      },
      body: write.body === undefined ? undefined : JSON.stringify(write.body),
      signal: abort.signal,
    });
    data = await readBody(res);
  } catch {
    return { kind: "network" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
  }
  if (abort.signal.aborted) return { kind: "network" };

  if (res.ok) return { kind: "ok", status: res.status, data };

  const body = (data && typeof data === "object" ? data : {}) as ErrorBody;
  const message = body.error ?? res.statusText ?? `HTTP ${res.status}`;

  if (res.status === 401) return { kind: "unauthorized", message };
  if (res.status === 429)
    return { kind: "rate-limited", retryAfterMs: retryAfterMs(res, body), message };
  if (res.status === 409 && body.code === WRITE_ERROR_CODES.idempotencyInProgress) {
    return { kind: "in-progress" };
  }
  if (body.code === WRITE_ERROR_CODES.accountMismatch) return { kind: "other-account" };
  if (res.status >= 500) return { kind: "server-error", status: res.status, message };
  return { kind: "refused", status: res.status, message, code: body.code, body: data };
}
