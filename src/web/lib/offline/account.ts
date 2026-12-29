import { ACCOUNT_HEADER } from "@/shared/constants/offline-sync";

let accountId: string | null = null;
const otherAccountListeners = new Set<() => void>();

export function accountInUse(): string | null {
  return accountId;
}

export function setAccountInUse(userId: string | null): void {
  accountId = userId;
}

export function accountHeaders(userId: string | null): Record<string, string> {
  return userId === null ? {} : { [ACCOUNT_HEADER]: userId };
}

export function onOtherAccount(listener: () => void): () => void {
  otherAccountListeners.add(listener);
  return () => void otherAccountListeners.delete(listener);
}

export function reportOtherAccount(): void {
  for (const listener of otherAccountListeners) listener();
}
