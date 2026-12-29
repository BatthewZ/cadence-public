import { onlineManager, QueryClient } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/web/lib/api/client";

import { startOfflineRuntime, stopOfflineRuntime } from "./runtime";
import { sendWrite } from "./send-write";

let storage: IDBFactory;
let open: (name: string, version?: number) => IDBOpenDBRequest;
let requests: string[];
let answerEdit: () => void;

const settle = () => new Promise((r) => setTimeout(r, 20));
const cannotOpen = () => {
  throw new Error("no storage");
};
const neverOpens = () => ({}) as IDBOpenDBRequest;

const edit = () => sendWrite({ method: "PATCH", path: "/edit", body: {}, label: "Edit" });
const read = () => api.get("/read");

beforeEach(() => {
  localStorage.clear();
  storage = new IDBFactory();
  open = storage.open.bind(storage);
  requests = [];
  answerEdit = () => undefined;
  vi.stubGlobal("indexedDB", {
    open: (...args: [string, number?]) => open(...args),
  });
  vi.stubGlobal("fetch", (path: string) => {
    requests.push(path);
    if (path === "/read") return Promise.resolve(Response.json({}));
    return new Promise<Response>((resolve) => {
      answerEdit = () => resolve(Response.json({}));
    });
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  onlineManager.setOnline(true);
});

afterEach(() => {
  answerEdit();
  stopOfflineRuntime();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

describe("a read made right after an edit", () => {
  it.each([
    ["is being stored", () => undefined],
    ["is sent directly because storage can't be opened", () => (open = cannotOpen)],
  ])("reaches the server after it, when the edit %s", async (_state, arrange) => {
    arrange();
    await startOfflineRuntime("ada", new QueryClient());
    const edited = edit();
    const loaded = read();
    await vi.waitFor(() => expect(requests).toContain("/edit"));
    await settle();
    expect(requests).toEqual(["/edit"]);
    answerEdit();
    await edited;
    await loaded;
    expect(requests).toEqual(["/edit", "/read"]);
  });

  it("goes ahead once an edit nobody can store or send is refused", async () => {
    open = cannotOpen;
    await startOfflineRuntime("ada", new QueryClient());
    onlineManager.setOnline(false);
    const refused = edit().catch((error: unknown) => error);
    await read();
    expect(await refused).toBeInstanceOf(Error);
    expect(requests).toEqual(["/read"]);
  });

  it("goes ahead at once when the queue is opening and nothing was edited", async () => {
    open = neverOpens;
    void startOfflineRuntime("ada", new QueryClient());
    await read();
    expect(requests).toEqual(["/read"]);
  });

  it("doesn't wait for the previous account's edit", async () => {
    open = cannotOpen;
    await startOfflineRuntime("ada", new QueryClient());
    const refused = edit().catch((error: unknown) => error);
    await vi.waitFor(() => expect(requests).toEqual(["/edit"]));
    await startOfflineRuntime("bob", new QueryClient());
    await read();
    expect(requests).toEqual(["/edit", "/read"]);
    answerEdit();
    expect(await refused).toMatchObject({ code: "account_mismatch" });
  });
});
