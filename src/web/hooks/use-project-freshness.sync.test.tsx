import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "@/shared/types/api";
import { useTaskActions } from "@/web/hooks/use-task-actions";
import { api } from "@/web/lib/api/client";
import { activeOutbox, startOfflineRuntime, stopOfflineRuntime } from "@/web/lib/offline/runtime";
import { projectTasksQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { taskFixture } from "@/web/test-fixtures";

import { useProjectFreshness } from "./use-project-freshness";

vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/web/lib/poll-interval", () => ({ jitteredInterval: () => () => 1_000_000 }));

const PROJECT_ID = "proj-1";
const TASKS = projectTasksQuery(PROJECT_ID);
const COVER_PATH = "/api/tasks/task-1/cover";
const ATTACHMENTS_PATH = "/api/tasks/task-1/attachments";

type WriteReply = "accept" | "no answer" | "server error";

const MINUTE = 60_000;
const wholeSecond = (ms: number) => Math.floor(ms / 1000) * 1000;

let clock = 0;
const pass = (ms: number) => void (clock += ms);

const server = {
  task: taskFixture(),
  taskCount: 1,
  changedAt: 0,
  onWrite: "accept" as WriteReply,
  taskReads: 0,
  readStatus: 200,
  heldReads: null as (() => void)[] | null,
  heldWrites: null as (() => void)[] | null,
  pollFails: false,
  change(fields: Partial<Task>) {
    this.task = { ...this.task, ...fields };
    this.changedAt = clock;
  },
  teammateRenames(title: string) {
    pass(MINUTE);
    this.change({ title });
  },
  releaseWrites() {
    const held = this.heldWrites ?? [];
    this.heldWrites = null;
    for (const release of held) release();
  },
  releaseReads() {
    const held = this.heldReads ?? [];
    this.heldReads = null;
    for (const release of held) release();
  },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function answer(path: string, init?: RequestInit): Promise<Response> {
  if (path.endsWith("/freshness")) {
    if (server.pollFails) return json(500, { error: "Broken" });
    return json(200, {
      freshness: {
        project: 1,
        tasks: wholeSecond(server.changedAt),
        taskGroups: 1,
        taskCount: server.taskCount,
        taskGroupCount: 1,
      },
    });
  }
  if (path === TASKS.path) {
    server.taskReads++;
    const reply =
      server.readStatus === 200
        ? json(200, { tasks: server.taskCount === 0 ? [] : [server.task] })
        : json(server.readStatus, { error: "Refused" });
    const held = server.heldReads;
    if (held) await new Promise<void>((resolve) => held.push(resolve));
    return reply;
  }
  if (init?.method === "PATCH") {
    if (server.onWrite === "no answer") throw new TypeError("Failed to fetch");
    if (server.onWrite === "server error") return json(500, { error: "Broken" });
    pass(MINUTE);
    server.change(JSON.parse(init.body as string) as Partial<Task>);
    return json(200, { task: server.task });
  }
  if (path === COVER_PATH || path === ATTACHMENTS_PATH) {
    const held = server.heldWrites;
    if (held) await new Promise<void>((resolve) => held.push(resolve));
    if (path === COVER_PATH) server.change({ coverImageKey: "teal" });
    return json(200, {});
  }
  throw new Error(`unexpected request ${init?.method ?? "GET"} ${path}`);
}

let qc: QueryClient;
let painted: Task[];

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

const shown = () => qc.getQueryData(TASKS.queryKey)?.tasks[0];

function useBoard() {
  useProjectFreshness(PROJECT_ID);
  const { data } = useQuery({ ...TASKS, staleTime: Infinity });
  return useTaskActions({
    task: data?.tasks[0] ?? taskFixture(),
    workspaceId: "ws-1",
  });
}

async function mountBoard() {
  const view = renderHook(useBoard, { wrapper });
  await waitFor(() => expect(shown()).toBeDefined());
  await settle();
  return view;
}

async function openBoard() {
  const view = await mountBoard();
  await poll();
  qc.getQueryCache().subscribe(() => {
    const task = shown();
    if (task && painted.at(-1) !== task) painted.push(task);
  });
  return view;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function poll() {
  await act(() => qc.refetchQueries({ queryKey: queryKeys.freshness.project(PROJECT_ID) }));
  await settle();
}

async function setPriorityHigh(view: Awaited<ReturnType<typeof openBoard>>) {
  painted = [];
  await act(() => view.result.current.handlePriorityChange("high"));
  await settle();
}

beforeEach(async () => {
  clock = wholeSecond(1_800_000_000_000);
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  Object.assign(server, {
    task: taskFixture({ title: "Mine", priority: "none" }),
    taskCount: 1,
    changedAt: clock - MINUTE,
    onWrite: "accept",
    taskReads: 0,
    readStatus: 200,
    heldReads: null,
    heldWrites: null,
    pollFails: false,
  });
  painted = [];
  vi.stubGlobal("fetch", vi.fn(answer));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await startOfflineRuntime("user-1", qc);
});

afterEach(() => {
  stopOfflineRuntime();
  qc.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a teammate's change around your own edit", () => {
  it("arrives on the next poll when it follows your edit immediately", async () => {
    const view = await openBoard();
    await setPriorityHigh(view);
    server.teammateRenames("Theirs");

    await poll();

    expect(shown()).toMatchObject({ title: "Theirs", priority: "high" });
  });

  it("arrives without another poll, and never undoes your edit, when you edit mid-refetch", async () => {
    const view = await openBoard();
    server.teammateRenames("Theirs");
    server.heldReads = [];
    await poll();
    expect(server.heldReads).toHaveLength(1);

    await setPriorityHigh(view);
    server.releaseReads();
    await settle();

    expect(shown()).toMatchObject({ title: "Theirs", priority: "high" });
    expect(painted.map((t) => t.priority)).not.toContain("none");
  });

  it("waits for an edit that is still to be retried, then arrives with it", async () => {
    const view = await openBoard();
    server.onWrite = "no answer";
    await setPriorityHigh(view);
    expect(activeOutbox()?.getStatus()).toMatchObject({ state: "waiting", pending: 1 });

    server.teammateRenames("Theirs");
    await poll();
    expect(shown()).toMatchObject({ title: "Mine", priority: "high" });

    server.onWrite = "accept";
    await act(() => activeOutbox()?.retry());
    await settle();

    expect(shown()).toMatchObject({ title: "Theirs", priority: "high" });
    expect(painted.map((t) => t.priority)).not.toContain("none");
  });

  it("is loaded once, not once per missed poll, when a stuck edit is discarded", async () => {
    const view = await openBoard();
    server.onWrite = "no answer";
    await setPriorityHigh(view);
    server.onWrite = "server error";
    while (activeOutbox()?.getStatus().state !== "blocked") {
      await act(() => activeOutbox()?.retry());
      await settle();
    }
    const readsBefore = server.taskReads;

    for (let i = 1; i <= 10; i++) {
      server.teammateRenames(`Theirs ${i}`);
      await poll();
    }
    expect(server.taskReads).toBe(readsBefore);
    expect(shown()).toMatchObject({ title: "Mine", priority: "high" });

    const [stuck] = (await activeOutbox()?.list()) ?? [];
    await act(() => activeOutbox()?.discard(stuck.id ?? -1));
    await settle();

    expect(shown()).toMatchObject({ title: "Theirs 10", priority: "none" });
    expect(server.taskReads - readsBefore).toBeLessThanOrEqual(2);
  });
});

describe("a teammate's change whose reload does not arrive", () => {
  it("shows on the next poll after the first reload failed", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    server.readStatus = 500;
    await poll();
    expect(shown()?.title).toBe("Mine");

    server.readStatus = 200;
    await poll();

    expect(shown()?.title).toBe("Theirs");
  });

  it("is asked for once per poll while the server keeps failing, and never again once loaded", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    pass(MINUTE);
    server.readStatus = 500;
    const readsBefore = server.taskReads;
    for (let i = 0; i < 3; i++) await poll();
    expect(server.taskReads - readsBefore).toBe(3);

    server.readStatus = 200;
    for (let i = 0; i < 4; i++) await poll();
    expect(server.taskReads - readsBefore).toBe(4);
  });

  it("is not asked for again when the server answers that it is gone or forbidden", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    pass(MINUTE);
    server.readStatus = 404;
    const readsBefore = server.taskReads;
    for (let i = 0; i < 3; i++) await poll();
    expect(server.taskReads - readsBefore).toBe(1);
  });

  it("shows on the next poll after something else cancelled the reload", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    server.heldReads = [];
    await poll();
    await act(() => qc.cancelQueries({ queryKey: TASKS.queryKey }));
    server.releaseReads();
    await settle();
    expect(shown()?.title).toBe("Mine");

    await poll();
    expect(shown()?.title).toBe("Theirs");
  });

  it("is loaded by the next visit although a local repaint made the failed reload look current", async () => {
    const view = await openBoard();
    server.teammateRenames("Theirs");
    server.readStatus = 500;
    await poll();
    act(() => {
      qc.setQueryData(TASKS.queryKey, (old) => old && { tasks: [...old.tasks] });
    });
    view.unmount();

    server.readStatus = 200;
    server.pollFails = true;
    await act(() => qc.refetchQueries({ queryKey: queryKeys.freshness.project(PROJECT_ID) }));
    server.pollFails = false;
    await mountBoard();

    expect(shown()?.title).toBe("Theirs");
  });

  it("is loaded by the next visit when the page was left while it was held back", async () => {
    const view = await openBoard();
    server.onWrite = "no answer";
    await setPriorityHigh(view);
    server.teammateRenames("Theirs");
    await poll();
    view.unmount();
    server.onWrite = "accept";
    await act(() => activeOutbox()?.retry());
    await settle();

    server.pollFails = true;
    await mountBoard();
    expect(shown()).toMatchObject({ title: "Theirs", priority: "high" });
  });

  it("shows while a slow reload is still running and the teammate keeps typing", async () => {
    await openBoard();
    const readsBefore = server.taskReads;
    server.heldReads = [];
    for (const title of ["T", "Th", "The"]) {
      pass(1500);
      server.change({ title });
      await poll();
    }
    expect(server.taskReads - readsBefore).toBe(1);

    painted = [];
    server.releaseReads();
    await settle();
    expect(painted.map((t) => t.title)).toEqual(["T", "The"]);
    expect(server.taskReads - readsBefore).toBe(2);
  });

  it("is asked for again when a reload never answers", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    server.heldReads = [];
    await poll();
    server.heldReads = null;
    pass(3 * MINUTE);

    await poll();
    expect(shown()?.title).toBe("Theirs");
  });
});

describe("a teammate's change around a write that skips the queue", () => {
  const paintCover = () =>
    act(() => {
      qc.setQueryData(
        TASKS.queryKey,
        (old) => old && { tasks: old.tasks.map((t) => ({ ...t, coverImageKey: "teal" })) }
      );
    });

  it.each([
    ["a cover", () => api.put(COVER_PATH, { color: "teal" })],
    ["an upload", () => api.post(ATTACHMENTS_PATH, new FormData())],
  ])("waits for %s still being saved, then arrives without another poll", async (_, send) => {
    await openBoard();
    server.heldWrites = [];
    paintCover();
    const sent = send();
    server.teammateRenames("Theirs");
    await poll();
    expect(shown()).toMatchObject({ title: "Mine", coverImageKey: "teal" });

    server.releaseWrites();
    await act(() => sent);
    await settle();
    expect(shown()?.title).toBe("Theirs");
  });

  it("does not show a reload that was already running when the write was sent", async () => {
    await openBoard();
    server.teammateRenames("Theirs");
    server.heldReads = [];
    await poll();

    painted = [];
    paintCover();
    await act(() => api.put(COVER_PATH, { color: "teal" }));
    server.releaseReads();
    await settle();

    expect(shown()).toMatchObject({ title: "Theirs", coverImageKey: "teal" });
    expect(painted.map((t) => t.coverImageKey)).not.toContain(null);
  });
});

describe("a teammate's change the poll's timestamp cannot tell from the last one", () => {
  it("shows both of two changes made in one second, with a single extra reload", async () => {
    await openBoard();
    const readsBefore = server.taskReads;
    server.teammateRenames("First");
    pass(100);
    await poll();
    expect(shown()?.title).toBe("First");
    pass(400);
    server.change({ title: "Second" });
    await poll();

    for (let i = 0; i < 6; i++) {
      pass(1500);
      await poll();
    }
    expect(shown()?.title).toBe("Second");
    expect(server.taskReads - readsBefore).toBe(2);
  });

  it("shows a change made in the second the page was opened", async () => {
    server.change({ title: "First" });
    await openBoard();
    pass(300);
    server.change({ title: "Second" });
    for (let i = 0; i < 4; i++) {
      pass(1500);
      await poll();
    }
    expect(shown()?.title).toBe("Second");
  });

  it("shows a change made after the page loaded and before the first poll got through", async () => {
    server.pollFails = true;
    await mountBoard();
    pass(1000);
    server.change({ title: "Theirs" });
    pass(20_000);
    server.pollFails = false;
    await poll();
    pass(3000);
    await poll();
    expect(shown()?.title).toBe("Theirs");
  });

  it("asks once more, not at every poll, when the reload after opening fails", async () => {
    await openBoard();
    server.readStatus = 500;
    for (let i = 0; i < 6; i++) {
      pass(1500);
      await poll();
    }
    expect(server.taskReads).toBe(2);
    expect(shown()?.title).toBe("Mine");
  });

  it("shows a deletion made while the page was closed", async () => {
    (await openBoard()).unmount();
    await settle();
    server.taskCount = 0;
    renderHook(useBoard, { wrapper });
    await settle();
    expect(qc.getQueryData(TASKS.queryKey)?.tasks).toEqual([]);
  });

  it("reloads once after opening a page, and not again while nothing changes", async () => {
    await openBoard();
    const readsBefore = server.taskReads;
    for (let i = 0; i < 6; i++) {
      pass(1500);
      await poll();
    }
    expect(readsBefore).toBe(1);
    expect(server.taskReads).toBe(2);
  });
});
