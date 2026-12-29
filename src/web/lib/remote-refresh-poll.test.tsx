import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POLL_TIME_LIMIT_MS } from "./api/client";
import { projectTasksQuery, unreadCountQuery } from "./queries";
import { useFreshnessPoll } from "./remote-refresh-poll";

const INTERVAL_MS = 1_500;

function Freshness() {
  useFreshnessPoll({
    queryKey: ["freshness"],
    path: "/api/projects/p1/freshness",
    intervalMs: INTERVAL_MS,
    enabled: true,
    watch: [],
  });
  return null;
}

function UnreadCount() {
  useQuery({ ...unreadCountQuery(), refetchInterval: INTERVAL_MS });
  return null;
}

function TaskList() {
  useQuery(projectTasksQuery("p1"));
  return null;
}

let asked: AbortSignal[];

const show = (screen: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{screen}</QueryClientProvider>);

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  asked = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (_path: string, { signal }: RequestInit) => {
    asked.push(signal ?? new AbortController().signal);
    return new Promise((_, reject) =>
      signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")))
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([
  ["the freshness poll", <Freshness key="freshness" />],
  ["the unread count", <UnreadCount key="unread" />],
])("%s", (_, screen) => {
  it("asks again after a request that is never answered, and drops that one", async () => {
    show(screen);
    await pass(POLL_TIME_LIMIT_MS - 1);
    expect(asked.map(({ aborted }) => aborted)).toEqual([false]);
    await pass(1 + 2 * INTERVAL_MS);
    expect(asked.map(({ aborted }) => aborted)).toEqual([true, false]);
  });
});

it("a task list may take minutes", async () => {
  show(<TaskList />);
  await pass(4 * 60_000);
  expect(asked.map(({ aborted }) => aborted)).toEqual([false]);
});
