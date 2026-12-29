import { accountInUse } from "../offline/account";
import { isStorageOff, pendingWriteCount, reopenQueue } from "../offline/runtime";
import { ApiError, assertStillFor } from "./client";
import { queueHadItsTurn } from "./client-writes";

const UNSAVED = "Your earlier changes haven't been saved yet. Try again once they have.";

export async function whenEditsAreSaved(): Promise<void> {
  const account = accountInUse();
  await reopenQueue();
  const hadItsTurn = await queueHadItsTurn();
  assertStillFor(account);
  const editsWait = pendingWriteCount() !== 0 && !isStorageOff();
  if (!hadItsTurn || editsWait) throw new ApiError(0, UNSAVED);
}

export async function downloadWhenEditsAreSaved(url: string): Promise<void> {
  await whenEditsAreSaved();
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  link.click();
}
