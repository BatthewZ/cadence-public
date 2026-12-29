import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import { api, ApiError, notifyUnauthorized, OfflineError } from "@/web/lib/api/client";
import { deviceChanges } from "@/web/lib/api/client-writes";

import { accountInUse, reportOtherAccount } from "./account";
import type { NewWrite, Outbox, SendAnswer } from "./outbox";
import { performWrite, type WriteOutcome, type WriteRequest } from "./perform-write";
import { findWriteRoute, inTurn, isOnline } from "./runtime";
import { noteSentDirectly } from "./sent-directly";

export type { WriteMethod, WriteRequest } from "./perform-write";

export type WriteResult<T> = { status: "sent"; data: T } | { status: "queued" };

const NEEDS_CONNECTION =
  "Offline saving is off in this tab, so this change needs a connection. Try again when you're back online.";

function writeOrder(): number {
  return performance.timeOrigin + performance.now();
}

function viaApi<T>({ method, path, body }: WriteRequest): Promise<T> {
  switch (method) {
    case "POST":
      return api.post<T>(path, body);
    case "PUT":
      return api.put<T>(path, body);
    case "PATCH":
      return api.patch<T>(path, body);
    case "DELETE":
      return api.delete<T>(path);
  }
}

const asSent = <T>(data: T): WriteResult<T> => ({ status: "sent", data });

export function sendWrite<T = unknown>(request: WriteRequest): Promise<WriteResult<T>> {
  const [result] = sendWrites<T>([request]);
  return result;
}

export function sendWrites<T = unknown>(requests: WriteRequest[]): Promise<WriteResult<T>>[] {
  const account = accountInUse();
  if (account === null) return requests.map((request) => viaApi<T>(request).then(asSent));
  const order = writeOrder();
  const writes = requests.map((request) => ({ request, key: crypto.randomUUID() }));
  const results = inTurn(() => deliver<T>(account, writes, order));
  deviceChanges.track(results.then((all) => Promise.allSettled(all)));
  return requests.map((_, i) => results.then((all) => all[i]));
}

type Results<T> = Promise<WriteResult<T>>[];

async function deliver<T>(account: string, writes: NewWrite[], order: number): Promise<Results<T>> {
  const route = await findWriteRoute(account);
  if (route === "account-changed") throw accountChanged();
  if (route === "needs-connection") throw new ApiError(0, NEEDS_CONNECTION);
  if (route === "direct") return sendDirectly<T>(account, writes);
  try {
    return await giveToQueue<T>(route, writes, order);
  } catch (error) {
    console.warn("[offline] a change couldn't be stored; finding another way to save it", error);
    return deliver<T>(account, writes, order);
  }
}

// Not `api.*`: that may wait for edits being made, and this is one.
async function sendDirectly<T>(account: string, writes: NewWrite[]): Promise<Results<T>> {
  noteSentDirectly(account);
  const results = writes.map(async ({ request, key }) => {
    const outcome = await performWrite({ ...request, key }, { account, fetch });
    if (accountInUse() !== account) throw accountChanged();
    return directResult<T>(outcome);
  });
  await Promise.allSettled(results);
  return results;
}

function directResult<T>(outcome: WriteOutcome): WriteResult<T> {
  switch (outcome.kind) {
    case "network":
      throw new OfflineError();
    case "in-progress":
      throw new ApiError(409, "This change is still being saved. Reload the page to see it.");
    case "other-account":
      reportOtherAccount();
      throw accountChanged();
    case "unauthorized":
      notifyUnauthorized();
      return toResult(outcome);
    default:
      return toResult(outcome);
  }
}

const accountChanged = () =>
  new ApiError(
    409,
    "This tab has switched to a different account, so this change wasn't saved.",
    WRITE_ERROR_CODES.accountMismatch
  );

async function giveToQueue<T>(
  outbox: Outbox,
  writes: NewWrite[],
  order: number
): Promise<Results<T>> {
  if (isOnline() && outbox.canSendNow()) {
    const answers = await outbox.send(writes, order);
    return answers.map((answer) => answer.then((given) => toResult<T>(given)));
  }
  await outbox.enqueueBatch(writes, order);
  return writes.map(() => Promise.resolve({ status: "queued" }));
}

function toResult<T>(answer: SendAnswer): WriteResult<T> {
  switch (answer.kind) {
    case "ok":
      return { status: "sent", data: answer.data as T };
    case "queued":
      return { status: "queued" };
    case "unauthorized":
      throw new ApiError(401, answer.message);
    case "rate-limited":
      throw new ApiError(429, answer.message);
    case "server-error":
      throw new ApiError(answer.status, answer.message);
    case "refused":
      throw new ApiError(answer.status, answer.message, answer.code, answer.body);
  }
}

export function sentData<T>(result: WriteResult<T>): T | undefined {
  return result.status === "sent" ? result.data : undefined;
}
