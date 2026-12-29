import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queryKeys } from "@/web/lib/query-keys";

vi.mock("@/web/lib/api/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client");
  return {
    ...actual,
    api: Object.assign(vi.fn(), {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    }),
  };
});

vi.mock("@/web/lib/poll-interval", () => ({
  jitteredInterval: vi.fn(() => () => 1_000_000),
}));

import { api, POLL_TIME_LIMIT_MS } from "@/web/lib/api/client";
import { jitteredInterval } from "@/web/lib/poll-interval";

import { useProjectFreshness } from "./use-project-freshness";

const mockGet = api.get as ReturnType<typeof vi.fn>;
const mockJitteredInterval = jitteredInterval as ReturnType<typeof vi.fn>;

const PROJECT_ID = "proj-1";
const FRESHNESS_KEY = queryKeys.freshness.project(PROJECT_ID);

let qc: QueryClient;

const LOADED_KEYS = [
  queryKeys.projects.detail(PROJECT_ID),
  queryKeys.projects.members(PROJECT_ID),
  queryKeys.projects.labels(PROJECT_ID),
  queryKeys.projects.tasks(PROJECT_ID),
  queryKeys.projects.taskGroups(PROJECT_ID),
  queryKeys.tasks.all,
];

function loadEverything() {
  for (const key of LOADED_KEYS) qc.setQueryData(key, "loaded");
}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

function invalidatedKeys(): string[] {
  return LOADED_KEYS.filter((key) => qc.getQueryState(key)?.isInvalidated).map((key) =>
    JSON.stringify(key)
  );
}

function poll(freshness: {
  project: number | null;
  tasks: number | null;
  taskGroups: number | null;
  taskCount?: number;
  taskGroupCount?: number;
}) {
  mockGet.mockResolvedValue({ freshness });
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function nextPoll(freshness: {
  project: number | null;
  tasks: number | null;
  taskGroups: number | null;
  taskCount?: number;
  taskGroupCount?: number;
}) {
  poll(freshness);
  await act(async () => {
    await qc.refetchQueries({ queryKey: FRESHNESS_KEY });
  });
  await flush();
}

async function mountWithBaseline(multiUser = true) {
  const view = renderHook(() => useProjectFreshness(PROJECT_ID, multiUser), {
    wrapper,
  });
  if (multiUser) {
    await waitFor(() => expect(qc.getQueryData(FRESHNESS_KEY)).toBeDefined());
  }
  await flush();
  return view;
}

beforeEach(() => {
  qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  loadEverything();
  poll({ project: 100, tasks: 200, taskGroups: 300 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  qc.clear();
});

describe("useProjectFreshness", () => {
  describe("polling gate", () => {
    it("does not poll at all in a single-member workspace", async () => {
      await mountWithBaseline(false);
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it("does not poll without a project id", async () => {
      renderHook(() => useProjectFreshness("", true), { wrapper });
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it("polls the project freshness endpoint when multi-member", async () => {
      await mountWithBaseline();
      expect(mockGet).toHaveBeenCalledWith(`/api/projects/${PROJECT_ID}/freshness`, {
        timeLimitMs: POLL_TIME_LIMIT_MS,
      });
    });

    it("jitters the poll interval around the documented 1.5s base", async () => {
      await mountWithBaseline();
      expect(mockJitteredInterval).toHaveBeenCalledWith(1500);
    });

    it("does not build an interval when polling is disabled", async () => {
      await mountWithBaseline(false);
      expect(mockJitteredInterval).not.toHaveBeenCalled();
    });
  });

  describe("baseline poll", () => {
    it("records timestamps without invalidating anything", async () => {
      await mountWithBaseline();
      expect(invalidatedKeys()).toEqual([]);
    });

    it("does not invalidate when nothing changed between polls", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: 200, taskGroups: 300 });
      expect(invalidatedKeys()).toEqual([]);
    });
  });

  describe("task changes", () => {
    it("invalidates BOTH the board list and any open task detail", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: 999, taskGroups: 300 });

      const keys = invalidatedKeys();
      expect(keys).toContain(JSON.stringify(queryKeys.projects.tasks(PROJECT_ID)));
      expect(keys).toContain(JSON.stringify(queryKeys.tasks.all));
    });

    it("leaves project and task-group caches alone", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: 999, taskGroups: 300 });

      const keys = invalidatedKeys();
      expect(keys).not.toContain(JSON.stringify(queryKeys.projects.detail(PROJECT_ID)));
      expect(keys).not.toContain(JSON.stringify(queryKeys.projects.taskGroups(PROJECT_ID)));
    });

    it("keeps firing across consecutive changes", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: 999, taskGroups: 300 });
      loadEverything();

      await nextPoll({ project: 100, tasks: 1000, taskGroups: 300 });
      expect(invalidatedKeys()).toContain(JSON.stringify(queryKeys.tasks.all));
    });
  });

  describe("project changes", () => {
    it("invalidates detail, members and labels", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 999, tasks: 200, taskGroups: 300 });

      const keys = invalidatedKeys();
      expect(keys).toContain(JSON.stringify(queryKeys.projects.detail(PROJECT_ID)));
      expect(keys).toContain(JSON.stringify(queryKeys.projects.members(PROJECT_ID)));
      expect(keys).toContain(JSON.stringify(queryKeys.projects.labels(PROJECT_ID)));
    });
  });

  describe("task group changes", () => {
    it("invalidates the task group list", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: 200, taskGroups: 999 });

      expect(invalidatedKeys()).toContain(
        JSON.stringify(queryKeys.projects.taskGroups(PROJECT_ID))
      );
    });
  });

  describe("degenerate payloads", () => {
    it("treats null timestamps as no-change rather than a change", async () => {
      await mountWithBaseline();
      await nextPoll({ project: 100, tasks: null, taskGroups: null });
      expect(invalidatedKeys()).toEqual([]);
    });

    it("invalidates the board when a task is deleted (count drops, timestamps don't move)", async () => {
      poll({ project: 100, tasks: 500, taskGroups: 300, taskCount: 4, taskGroupCount: 3 });
      await mountWithBaseline();

      await nextPoll({
        project: 100,
        tasks: 500,
        taskGroups: 300,
        taskCount: 3,
        taskGroupCount: 3,
      });
      expect(invalidatedKeys()).toContain(JSON.stringify(queryKeys.projects.tasks(PROJECT_ID)));
      expect(invalidatedKeys()).not.toContain(
        JSON.stringify(queryKeys.projects.taskGroups(PROJECT_ID))
      );
    });

    it("invalidates task groups when the last-updated group is deleted", async () => {
      poll({ project: 100, tasks: 500, taskGroups: 300, taskCount: 4, taskGroupCount: 3 });
      await mountWithBaseline();

      await nextPoll({
        project: 100,
        tasks: 500,
        taskGroups: 200,
        taskCount: 4,
        taskGroupCount: 2,
      });
      expect(invalidatedKeys()).toContain(
        JSON.stringify(queryKeys.projects.taskGroups(PROJECT_ID))
      );
    });

    it("invalidates once a null becomes a real timestamp", async () => {
      poll({ project: 100, tasks: null, taskGroups: null });
      await mountWithBaseline();

      await nextPoll({ project: 100, tasks: 500, taskGroups: null });
      expect(invalidatedKeys()).toContain(JSON.stringify(queryKeys.tasks.all));
    });
  });
});
