import { onlineManager, QueryClient } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { projectTasksQuery } from "@/web/lib/queries";
import { taskFixture } from "@/web/test-fixtures";

import { deleteOfflineDb } from "../offline/idb";
import { MAX_SERVER_ERROR_ATTEMPTS } from "../offline/outbox";
import { WRITE_TIMEOUT_MS } from "../offline/perform-write";
import { activeOutbox, startOfflineRuntime, stopOfflineRuntime } from "../offline/runtime";
import { duplicateTasks } from "../writes/duplicate-tasks";
import { editTask } from "../writes/tasks";
import { api } from "./client";
import { downloadWhenEditsAreSaved, whenEditsAreSaved } from "./client-saved-edits";
import { deviceChanges, EARLIER_EDITS_PATIENCE_MS } from "./client-writes";

const LIST = projectTasksQuery("proj-1").queryKey;
const task = taskFixture({ id: "t-1", title: "Water" });
const UNSAVED = expect.stringContaining("haven't been saved yet") as string;

type Answer = "at once" | "never" | "server error" | number;

const server = {
  titles: ["Water"],
  renames: "at once" as Answer,
  received: [] as string[],
};

const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function respond(path: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  if (method !== "GET") server.received.push(`${method} ${path}`);
  if (method === "PATCH") {
    const { renames } = server;
    if (renames === "server error") return Response.json({ error: "Down" }, { status: 500 });
    if (renames === "never") {
      return new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")))
      );
    }
    if (typeof renames === "number") await after(renames);
    const { title } = JSON.parse(init.body as string) as { title: string };
    server.titles[0] = title;
    return Response.json({ task: { ...task, title } });
  }
  if (path.endsWith("/endless")) return new Promise(() => {});
  if (path.endsWith("/duplicate")) {
    const copy = { ...task, id: "copy", title: `${server.titles[0]} (copy)` };
    server.titles.push(copy.title);
    return Response.json({ task: copy });
  }
  return Response.json({ tasks: [], ok: true });
}

let qc: QueryClient;
let account: string;
const input = { task, workspaceId: "ws-1" };
const rename = (title = "Water the plants") =>
  void editTask.perform(qc, [{ ...input, fields: { title } }]);
const duplicates = () => server.received.filter((request) => request.endsWith("/duplicate"));

function outcomeOf(work: Promise<unknown>) {
  const seen = { outcome: "waiting" as unknown };
  work.then(
    () => (seen.outcome = "done"),
    (error: unknown) => (seen.outcome = error instanceof Error ? error.message : error)
  );
  return seen;
}

beforeEach(async () => {
  Object.assign(server, { titles: ["Water"], renames: "at once", received: [] });
  vi.stubGlobal("fetch", vi.fn(respond));
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  qc = new QueryClient();
  account = crypto.randomUUID();
  await startOfflineRuntime(account, qc);
  qc.setQueryData(LIST, { tasks: [task] });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  stopOfflineRuntime();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe("duplicating a task renamed a moment ago", () => {
  it.each([0, 1_000, 4_000])("copies the new title when the rename takes %i ms", async (ms) => {
    server.renames = ms;
    rename();
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(ms + 200);
    expect(duplicating.outcome).toBe("done");
    expect(server.titles).toEqual(["Water the plants", "Water the plants (copy)"]);
  });

  it("copies the last of several titles", async () => {
    server.renames = 500;
    for (const title of ["One", "Two", "Three"]) rename(title);
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(2_500);
    expect(duplicating.outcome).toBe("done");
    expect(server.titles).toEqual(["Three", "Three (copy)"]);
  });

  it("says so within seconds, and copies nothing, when the rename gets no answer", async () => {
    server.renames = "never";
    rename();
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS + 200);
    expect(duplicating.outcome).toEqual(UNSAVED);
    await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    expect(duplicates()).toEqual([]);
  });

  it("says so at once when the queue is stopped by an edit that keeps failing", async () => {
    server.renames = "server error";
    onlineManager.setOnline(false);
    rename();
    await vi.advanceTimersByTimeAsync(100);
    onlineManager.setOnline(true);
    for (let i = 0; i < MAX_SERVER_ERROR_ATTEMPTS; i++) await vi.advanceTimersByTimeAsync(60_000);
    expect(activeOutbox()?.getStatus().blockedReason).toBe("stuck");

    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(100);
    expect(duplicating.outcome).toEqual(UNSAVED);
    expect(duplicates()).toEqual([]);
  });

  it("gives up on a backlog of 300 edits that is still being sent", async () => {
    server.renames = 100;
    onlineManager.setOnline(false);
    for (let i = 0; i < 300; i++) rename(`Title ${i}`);
    await vi.advanceTimersByTimeAsync(500);
    onlineManager.setOnline(true);
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS + 200);
    expect(duplicating.outcome).toEqual(UNSAVED);
    expect(duplicates()).toEqual([]);
  });
});

describe("in a tab whose offline saving is off", () => {
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stopOfflineRuntime();
    const broken = new IDBFactory();
    broken.open = () => {
      throw new DOMException("", "InvalidStateError");
    };
    globalThis.indexedDB = broken;
    await startOfflineRuntime(account, qc);
    qc.setQueryData(LIST, { tasks: [task] });
    expect(activeOutbox()).toBeNull();
  });

  afterEach(() => vi.mocked(console.warn).mockRestore());

  it("a copy waits for a rename that was sent directly", async () => {
    server.renames = 1_000;
    rename();
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(1_200);
    expect(duplicating.outcome).toBe("done");
    expect(server.titles).toEqual(["Water the plants", "Water the plants (copy)"]);
  });

  it("isn't made, and says why, when that rename gets no answer", async () => {
    server.renames = "never";
    rename();
    const duplicating = outcomeOf(duplicateTasks(qc, [input]));
    await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS + 200);
    expect(duplicating.outcome).toEqual(UNSAVED);
    expect(duplicates()).toEqual([]);
  });
});

it("doesn't act for an account that signed in while it waited", async () => {
  server.renames = "never";
  rename();
  const waiting = outcomeOf(whenEditsAreSaved());
  await vi.advanceTimersByTimeAsync(100);
  void startOfflineRuntime("u2", qc);
  await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS);
  expect(waiting.outcome).toEqual(expect.stringContaining("different account"));
});

describe("a write sent outside the queue", () => {
  it("follows the edits being sent, and isn't held up by another like it", async () => {
    server.renames = 1_000;
    rename();
    await vi.advanceTimersByTimeAsync(100);
    const both = outcomeOf(Promise.all([api.post("/api/first", {}), api.delete("/api/second")]));
    expect(deviceChanges.inProgress()).toBe(3);
    await vi.advanceTimersByTimeAsync(500);
    expect(server.received).toEqual(["PATCH /api/tasks/t-1"]);
    await vi.advanceTimersByTimeAsync(700);
    expect(both.outcome).toBe("done");
    expect(server.received.slice(1).sort()).toEqual(["DELETE /api/second", "POST /api/first"]);
  });

  it("goes ahead when they are still unanswered after a few seconds", async () => {
    server.renames = "never";
    rename();
    await vi.advanceTimersByTimeAsync(100);
    const sending = outcomeOf(api.post("/api/other", {}));
    await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS + 200);
    expect(sending.outcome).toBe("done");
  });
});

it("doesn't wait for an upload in progress", async () => {
  void api.post("/api/uploads/endless", {}).catch(() => {});
  const waiting = outcomeOf(whenEditsAreSaved());
  await vi.advanceTimersByTimeAsync(100);
  expect(waiting.outcome).toBe("done");
});

it("opens a queue whose connection was closed, rather than refusing until the next edit", async () => {
  await deleteOfflineDb(account);
  expect(activeOutbox()).toBeNull();
  const waiting = outcomeOf(whenEditsAreSaved());
  await vi.advanceTimersByTimeAsync(200);
  expect(waiting.outcome).toBe("done");
});

describe("a download", () => {
  const downloaded = vi.fn<(url: string) => void>();

  beforeEach(() => {
    downloaded.mockClear();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloaded(this.pathname);
    });
  });

  afterEach(() => void vi.restoreAllMocks());

  it("starts once the edits being sent are saved", async () => {
    server.renames = 1_000;
    rename();
    void downloadWhenEditsAreSaved("/api/export");
    await vi.advanceTimersByTimeAsync(500);
    expect(downloaded).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700);
    expect(server.titles).toEqual(["Water the plants"]);
    expect(downloaded).toHaveBeenCalledExactlyOnceWith("/api/export");
  });

  it("doesn't start, and says why, while edits wait", async () => {
    server.renames = "never";
    rename();
    const download = outcomeOf(downloadWhenEditsAreSaved("/api/export"));
    await vi.advanceTimersByTimeAsync(EARLIER_EDITS_PATIENCE_MS + 200);
    expect(download.outcome).toEqual(UNSAVED);
    expect(downloaded).not.toHaveBeenCalled();
  });
});
