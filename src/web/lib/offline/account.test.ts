import { onlineManager, QueryClient } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCOUNT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  WRITE_ERROR_CODES,
} from "@/shared/constants/offline-sync";

const TASKS = ["projects", "p1", "tasks"];

const browser = {
  cookie: "ada",
  applied: [] as { as: string; path: string; key: string | null }[],
  refusals: 0,
  holdReplies: null as Promise<void> | null,
};

async function server(path: string, init?: RequestInit): Promise<Response> {
  const signedInAs = browser.cookie;
  const headers = new Headers(init?.headers);
  const intendedFor = headers.get(ACCOUNT_HEADER);
  if (intendedFor !== null && intendedFor !== signedInAs) {
    browser.refusals++;
    return Response.json(
      { error: "Signed in to a different account", code: WRITE_ERROR_CODES.accountMismatch },
      { status: 409 }
    );
  }
  const isRead = (init?.method ?? "GET") === "GET";
  if (!isRead) {
    browser.applied.push({ as: signedInAs, path, key: headers.get(IDEMPOTENCY_KEY_HEADER) });
  }
  await browser.holdReplies;
  return Response.json({ readAs: signedInAs });
}

async function openTab(userId: string) {
  vi.resetModules();
  const runtime = await import("./runtime");
  const { sendWrite, sendWrites } = await import("./send-write");
  const { api } = await import("@/web/lib/api/client");
  const { onOtherAccount } = await import("./account");
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const askedWhoIsSignedIn = vi.fn();
  const refused = vi.fn();
  onOtherAccount(askedWhoIsSignedIn);
  await runtime.startOfflineRuntime(userId, queryClient);
  runtime.activeOutbox()?.subscribeRefusals(refused);
  return { ...runtime, sendWrite, sendWrites, api, queryClient, askedWhoIsSignedIn, refused };
}
type Tab = Awaited<ReturnType<typeof openTab>>;

const edit = (id: string) => ({
  method: "PATCH" as const,
  path: `/api/tasks/${id}`,
  body: { title: id },
  label: `Rename ${id}`,
});

const settle = () => new Promise((r) => setTimeout(r, 30));

const storedPaths = async (tab: Tab) =>
  ((await tab.activeOutbox()?.list()) ?? []).map((w) => w.path);

let tabs: Tab[];
async function open(userId: string) {
  const tab = await openTab(userId);
  tabs.push(tab);
  return tab;
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  Object.assign(browser, { cookie: "ada", applied: [], refusals: 0, holdReplies: null });
  vi.stubGlobal("fetch", vi.fn(server));
  tabs = [];
});

afterEach(() => {
  for (const tab of tabs) tab.stopOfflineRuntime();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

async function signInAsBobInAnotherTab() {
  browser.cookie = "bob";
  return open("bob");
}

describe("when another tab signs in as someone else", () => {
  it("keeps a new write in its own account's queue, reporting no error", async () => {
    const ada = await open("ada");
    await signInAsBobInAnotherTab();

    await expect(ada.sendWrite(edit("a"))).resolves.toEqual({ status: "queued" });
    await settle();

    expect(browser.applied).toEqual([]);
    expect(await storedPaths(ada)).toEqual(["/api/tasks/a"]);
    expect(ada.refused).not.toHaveBeenCalled();
    expect(ada.askedWhoIsSignedIn).toHaveBeenCalled();
  });

  it("keeps writes queued offline, in order, and sends them once their account is back", async () => {
    const ada = await open("ada");
    onlineManager.setOnline(false);
    await ada.sendWrite(edit("first"));
    await Promise.all(ada.sendWrites([edit("bulk-1"), edit("bulk-2")]));
    const bob = await signInAsBobInAnotherTab();
    onlineManager.setOnline(true);
    await settle();

    expect(browser.applied).toEqual([]);
    expect(ada.refused).not.toHaveBeenCalled();
    expect(await storedPaths(ada)).toHaveLength(3);
    expect(await storedPaths(bob)).toEqual([]);

    browser.cookie = "ada";
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await settle();
    expect(browser.applied.map(({ as, path }) => `${as} ${path}`)).toEqual([
      "ada /api/tasks/first",
      "ada /api/tasks/bulk-1",
      "ada /api/tasks/bulk-2",
    ]);
    expect(await storedPaths(ada)).toEqual([]);
  });

  it("tries again by itself, without waiting for a reconnect or another write", async () => {
    const ada = await open("ada");
    browser.cookie = "bob";
    await ada.sendWrite(edit("a"));
    expect(ada.activeOutbox()?.getStatus()).toMatchObject({ state: "waiting", pending: 1 });
    expect(ada.activeOutbox()?.getStatus().nextRetryAt).toBeGreaterThan(Date.now());
  });

  it("still sends the new account's own writes", async () => {
    await open("ada");
    const bob = await signInAsBobInAnotherTab();
    await expect(bob.sendWrite(edit("b"))).resolves.toMatchObject({ status: "sent" });
    expect(browser.applied).toEqual([
      { as: "bob", path: "/api/tasks/b", key: expect.any(String) as string },
    ]);
  });

  it("never puts a response from the other account's session in this account's cache", async () => {
    const ada = await open("ada");
    const load = () =>
      ada.queryClient.fetchQuery({ queryKey: TASKS, queryFn: () => ada.api.get("/api/tasks") });
    await expect(load()).resolves.toEqual({ readAs: "ada" });
    await signInAsBobInAnotherTab();

    await expect(load()).rejects.toMatchObject({ code: WRITE_ERROR_CODES.accountMismatch });
    expect(ada.queryClient.getQueryData(TASKS)).toEqual({ readAs: "ada" });
    expect(ada.askedWhoIsSignedIn).toHaveBeenCalled();
  });

  it("refuses an online-only write instead of applying it to the other account", async () => {
    const ada = await open("ada");
    browser.cookie = "bob";
    await expect(ada.api.post("/api/workspaces", {})).rejects.toMatchObject({ status: 409 });
    expect(browser.applied).toEqual([]);
  });
});

describe("when this tab changes account with a request in flight", () => {
  async function switchMidRequest(tab: Tab, request: () => Promise<unknown>) {
    let release!: () => void;
    browser.holdReplies = new Promise((r) => (release = r));
    const outcome = request().then(
      (data) => ({ data }),
      (error: unknown) => ({ error })
    );
    await settle();
    browser.cookie = "bob";
    await tab.startOfflineRuntime("bob", tab.queryClient);
    release();
    return outcome;
  }

  it("doesn't hand a late read to the next account's screens", async () => {
    const tab = await open("ada");
    const outcome = await switchMidRequest(tab, () => tab.api.get("/api/tasks"));
    expect(outcome).toMatchObject({ error: { code: WRITE_ERROR_CODES.accountMismatch } });
  });

  it("answers a write in flight as queued", async () => {
    const tab = await open("ada");
    const outcome = await switchMidRequest(tab, () => tab.sendWrite(edit("a")));
    expect(outcome).toEqual({ data: { status: "queued" } });
  });
});

it("names no account once the runtime has stopped", async () => {
  const tab = await open("ada");
  await tab.wipeOfflineData("ada");
  browser.cookie = "bob";
  await expect(tab.api.get("/api/invitations/t")).resolves.toEqual({ readAs: "bob" });
});

it("starts with an empty memory, so a read made before anyone was known isn't kept", async () => {
  const tab = await open("ada");
  tab.stopOfflineRuntime();
  tab.queryClient.setQueryData(TASKS, { readAs: "bob" });
  await tab.startOfflineRuntime("ada", tab.queryClient);
  expect(tab.queryClient.getQueryData(TASKS)).toBeUndefined();
});
