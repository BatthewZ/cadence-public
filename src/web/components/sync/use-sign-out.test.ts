import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useTaskDrafts } from "@/web/components/task/detail/task-drafts";
import { deviceChanges } from "@/web/lib/api/client-writes";
import { readCachedSession, writeCachedSession } from "@/web/lib/auth/session-cache";
import { STORAGE_DEADLINE_MS } from "@/web/lib/offline/idb";
import { noteSentDirectly, sentDirectlyAt } from "@/web/lib/offline/sent-directly";

import { forgetThisDevice, useSignOut } from "./use-sign-out";

const signOut = vi.hoisted(() => vi.fn(() => Promise.resolve({ error: null })));
vi.mock("@/web/lib/auth/auth-client", () => ({
  signOut,
  forgetSession: () => undefined,
  useSession: () => ({ data: { user: { id: "ada" } } }),
}));

const session = {
  user: { id: "ada" },
  session: { expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
};

beforeEach(() => {
  localStorage.clear();
  writeCachedSession(session);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("forgets the session when deleting the saved data never ends, and keeps the note about edits that may remain", async () => {
  vi.stubGlobal("indexedDB", { deleteDatabase: () => ({}) });
  noteSentDirectly("ada");
  expect(readCachedSession()).not.toBeNull();
  const finished = vi.fn();
  void forgetThisDevice("ada", new QueryClient()).then(finished);

  await vi.advanceTimersByTimeAsync(STORAGE_DEADLINE_MS);
  expect(finished).toHaveBeenCalled();
  expect(readCachedSession()).toBeNull();
  expect(sentDirectlyAt("ada")).not.toBeNull();
});

it("forgets what the person was still writing in a task", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const visitTask = () => renderHook(() => useTaskDrafts("ada", "task-1"));
  const before = visitTask();
  act(() => before.result.current[1](() => ({ comment: "Private thought" })));
  expect(visitTask().result.current[0].comment).toBe("Private thought");

  await act(() => forgetThisDevice("ada", new QueryClient()));
  expect(visitTask().result.current[0].comment).toBe("");
});

it("asks first while an edit is still being saved", () => {
  deviceChanges.track(new Promise(() => undefined));
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: new QueryClient() }, children);
  const { result } = renderHook(() => useSignOut(vi.fn()), { wrapper });

  act(() => result.current.request());
  expect(result.current.confirming).toBe("unknown");
  expect(signOut).not.toHaveBeenCalled();
});
