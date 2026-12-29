import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";

import { openOfflineDb, OUTBOX_STORE } from "./idb";

it("stores a batch of writes whole or not at all", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const db = await openOfflineDb("u1");
  const uncloneable = { label: "b", body: () => undefined };
  await expect(db.addAll(OUTBOX_STORE, [{ label: "a" }, uncloneable])).rejects.toThrow();
  expect(await db.getAll(OUTBOX_STORE)).toEqual([]);
  db.close();
  vi.unstubAllGlobals();
});
