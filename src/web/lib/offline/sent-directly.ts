const keyOf = (userId: string) => `cadence:sent-directly:${userId}`;

function inLocalStorage<T>(run: (storage: Storage) => T): T | null {
  try {
    return run(localStorage);
  } catch (error) {
    console.warn("[offline] can't use localStorage to note which edits were sent directly", error);
    return null;
  }
}

export function noteSentDirectly(userId: string): void {
  inLocalStorage((storage) => storage.setItem(keyOf(userId), String(Date.now())));
}

export function sentDirectlyAt(userId: string): number | null {
  const at = inLocalStorage((storage) => storage.getItem(keyOf(userId)));
  return at === null ? null : Number(at);
}

export function forgetSentDirectly(userId: string): void {
  inLocalStorage((storage) => storage.removeItem(keyOf(userId)));
}
