let asked = false;

// Only after sign-in: Firefox answers this with a permission prompt.
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (asked) return null;
  asked = true;
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  if (!storage?.persist) return null;
  try {
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return null;
  }
}
