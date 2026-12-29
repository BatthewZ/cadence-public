import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { WRITE_TIMEOUT_MS } from "@/web/lib/offline/perform-write";
import { startOfflineRuntime, stopOfflineRuntime } from "@/web/lib/offline/runtime";
import {
  projectQuery,
  projectTasksQuery,
  taskQuery,
  workspaceProjectsQuery,
} from "@/web/lib/queries";
import type { CoverTarget } from "@/web/lib/writes/covers";
import { taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { useCoverChange } from "./use-cover-change";
import { resolveCoverDisplay } from "./use-project-cover";
import { useTaskCover } from "./use-task-cover";

const toast = vi.hoisted(() => vi.fn(() => "toast"));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));

const photo: UnsplashCoverPayload = {
  id: "photo-1",
  rawUrl: "https://images.unsplash.com/photo-1",
  url: "https://images.unsplash.com/photo-1?w=1080",
  thumbUrl: "https://images.unsplash.com/photo-1?w=200",
  blurHash: null,
  color: null,
  description: null,
  width: 4000,
  height: 3000,
  photoUrl: "https://unsplash.com/photos/photo-1",
  downloadLocation: "https://api.unsplash.com/photos/photo-1/download",
  user: { name: "Ada", username: "ada", profileUrl: "https://unsplash.com/@ada" },
};
const PREVIEW = "blob:preview";
const OLD = "covers/old.png";
const picture = new File(["pixels"], "team.png", { type: "image/png" });

const task = taskFixture({ id: "t-1", coverImageKey: OLD, coverUnsplash: null });
const project = { id: "proj-1", name: "Launch", workspaceId: "ws-1" };
const listedProject: WorkspaceProject = {
  ...project,
  description: null,
  status: "active",
  icon: null,
  coverImageKey: OLD,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  memberCount: 1,
  taskGroupCount: 1,
};

type Copy = { coverImageKey?: string | null; coverUnsplash?: unknown } | undefined;

const OWNERS: { owner: string; path: string; target: CoverTarget; copies: () => Copy[] }[] = [
  {
    owner: "task",
    path: "/api/tasks/t-1/cover",
    target: { task, workspaceId: "ws-1" },
    copies: () => [
      qc.getQueryData(taskQuery("t-1").queryKey)?.task,
      qc.getQueryData(projectTasksQuery("proj-1").queryKey)?.tasks[0],
    ],
  },
  {
    owner: "project",
    path: "/api/projects/proj-1/cover",
    target: { project },
    copies: () => [
      qc.getQueryData(projectQuery("proj-1").queryKey)?.project,
      qc.getQueryData(workspaceProjectsQuery("ws-1").queryKey)?.projects[0],
    ],
  },
];

const server = {
  received: [] as string[],
  replies: [] as ("accept" | "never" | "refuse" | "later")[],
  answerLater: () => {},
};

function respond(path: string, init: RequestInit = {}): Promise<Response> {
  const lost = new Promise<Response>((_, reject) =>
    init.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")))
  );
  const method = init.method ?? "GET";
  if (method === "GET") return lost;
  server.received.push(`${method} ${path}`);
  const reply = server.replies.shift() ?? "accept";
  if (reply === "never") return lost;
  if (reply === "refuse") {
    return Promise.resolve(Response.json({ error: "Storage is full" }, { status: 507 }));
  }
  if (method === "DELETE") return Promise.resolve(Response.json({ ok: true }));
  const changed = Response.json(
    path.endsWith("unsplash")
      ? { coverImageKey: null, coverUnsplash: photo }
      : { coverImageKey: "covers/new.png", coverUnsplash: null }
  );
  if (reply === "later") {
    return new Promise((resolve) => (server.answerLater = () => resolve(changed)));
  }
  return Promise.resolve(changed);
}

let qc: QueryClient;
const revokeObjectURL = vi.fn();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={qc}>{children}</QueryClientProvider>
);

function renderCover(target: CoverTarget) {
  return renderHook(() => useCoverChange(target), { wrapper }).result.current;
}

const nameOf = (copy: Copy) => (copy?.coverUnsplash ? "photo" : (copy?.coverImageKey ?? "none"));

const settle = (ms = 20) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(async () => {
  Object.assign(server, { received: [], replies: [] });
  toast.mockClear();
  URL.createObjectURL = () => PREVIEW;
  revokeObjectURL.mockClear();
  URL.revokeObjectURL = revokeObjectURL;
  vi.stubGlobal("fetch", vi.fn(respond));
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  qc = new QueryClient();
  await startOfflineRuntime("u1", qc);
  qc.setQueryData(taskQuery("t-1").queryKey, {
    task: taskDetailFixture({ id: "t-1", coverImageKey: OLD, coverUnsplash: null }),
  });
  qc.setQueryData(projectTasksQuery("proj-1").queryKey, { tasks: [task] });
  qc.setQueryData(projectQuery("proj-1").queryKey, {
    project: { ...project, status: "active", coverImageKey: OLD, coverUnsplash: null },
  });
  qc.setQueryData(workspaceProjectsQuery("ws-1").queryKey, { projects: [listedProject] });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  stopOfflineRuntime();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

type Cover = ReturnType<typeof useCoverChange>;

const CHANGES: [string, string, string, string, (cover: Cover) => Promise<void>][] = [
  ["a photo", "photo", "photo", "PUT", (cover) => cover.handleCoverApplyUnsplash(photo)],
  ["an upload", PREVIEW, "covers/new.png", "PUT", (cover) => cover.handleCoverUpload(picture)],
  ["a removal", "none", "none", "DELETE", (cover) => cover.handleCoverRemove()],
];

describe.each(OWNERS)("the cover of a $owner", ({ path, target, copies }) => {
  const shown = () => copies().map(nameOf);

  it.each(CHANGES)(
    "%s shows everywhere at once and stays",
    async (_, now, then, method, choose) => {
      const cover = renderCover(target);
      act(() => void choose(cover));
      expect(shown()).toEqual([now, now]);
      await settle();
      expect(shown()).toEqual([then, then]);
      expect(server.received).toEqual([`${method} ${path}${then === "photo" ? "/unsplash" : ""}`]);
      expect(toast).not.toHaveBeenCalled();
    }
  );

  it.each(CHANGES)("%s that is refused is undone and says why, once", async (...change) => {
    const [, now, , , choose] = change;
    server.replies = ["refuse"];
    const cover = renderCover(target);
    act(() => void choose(cover));
    expect(shown()).toEqual([now, now]);
    await settle();
    expect(shown()).toEqual([OLD, OLD]);
    expect(toast.mock.calls).toEqual([["Storage is full", { variant: "error" }]]);
  });

  it.each(CHANGES)("%s that is never answered is undone and says so, once", async (...change) => {
    server.replies = ["never"];
    const cover = renderCover(target);
    act(() => void change[4](cover));
    await settle(2 * WRITE_TIMEOUT_MS);
    expect(shown()).toEqual([OLD, OLD]);
    expect(toast).toHaveBeenCalledOnce();
    expect(server.received).toHaveLength(1);
  });

  it.each(CHANGES)("%s changes nothing without a connection", async (...change) => {
    onlineManager.setOnline(false);
    const cover = renderCover(target);
    act(() => void change[4](cover));
    await settle();
    expect(shown()).toEqual([OLD, OLD]);
    expect(toast.mock.calls).toEqual([
      [expect.stringContaining("needs a connection"), { variant: "error" }],
    ]);
    expect(server.received).toEqual([]);
  });

  it("ends on the last one chosen, each sent after the one before it is answered", async () => {
    const cover = renderCover(target);
    server.replies = ["never"];
    act(() => void cover.handleCoverApplyUnsplash(photo));
    act(() => void cover.handleCoverUpload(picture));
    await settle();
    expect(shown()).toEqual([PREVIEW, PREVIEW]);
    expect(resolveCoverDisplay(copies()[0]?.coverImageKey, null)).toMatchObject({
      coverUrl: PREVIEW,
      coverUploading: true,
    });
    expect(server.received).toEqual([`PUT ${path}/unsplash`]);

    await settle(WRITE_TIMEOUT_MS);
    expect(server.received).toEqual([`PUT ${path}/unsplash`, `PUT ${path}`]);
    expect(shown()).toEqual(["covers/new.png", "covers/new.png"]);
  });
});

it("a task's panel shows the picture itself while it uploads, then the stored one", async () => {
  const { result: cover } = renderHook(
    () => {
      const { data } = useQuery({ ...taskQuery("t-1"), staleTime: Infinity });
      return useTaskCover({ task: data!.task, workspaceId: "ws-1" });
    },
    { wrapper }
  );
  server.replies = ["later"];
  act(() => void cover.current.handleCoverUpload(picture));
  await settle();
  expect(cover.current).toMatchObject({ coverUrl: PREVIEW, coverUploading: true });

  server.answerLater();
  await settle();
  expect(cover.current).toMatchObject({
    coverUrl: "/api/uploads/covers/new.png",
    coverUploading: false,
  });
  expect(revokeObjectURL).toHaveBeenCalledWith(PREVIEW);
});
