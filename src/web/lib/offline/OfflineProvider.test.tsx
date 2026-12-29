import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OfflineProvider } from "./OfflineProvider";
import { startOfflineRuntime, stopOfflineRuntime } from "./runtime";

const tasksKey = ["projects", "p1", "tasks"];
let queryClient: QueryClient;
let screensShown: string[];

function Screen({ userId }: { userId: string }) {
  const [shown] = useState(() => {
    const cached = JSON.stringify(queryClient.getQueryData(tasksKey) ?? null);
    screensShown.push(`${userId} sees ${cached}`);
    return cached;
  });
  return <p>{`${userId} sees ${shown}`}</p>;
}

const app = (userId: string) => (
  <QueryClientProvider client={queryClient}>
    <OfflineProvider userId={userId}>
      <Screen userId={userId} />
    </OfflineProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  queryClient = new QueryClient();
  screensShown = [];
});

afterEach(() => {
  act(() => stopOfflineRuntime());
  vi.restoreAllMocks();
});

describe("OfflineProvider", () => {
  it("shows the app when this device's storage can't be opened", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("Storage is disabled", "SecurityError");
    });
    render(app("u1"));
    expect(await screen.findByText("u1 sees null")).toBeInTheDocument();
  });

  it("waits again when the account changes away and back, instead of showing the other's data", async () => {
    const { rerender } = render(app("u1"));
    await screen.findByText("u1 sees null");
    rerender(app("u2"));
    await screen.findByText("u2 sees null");
    act(() => void queryClient.setQueryData(tasksKey, "u2-secret"));

    rerender(app("u1"));
    await screen.findByText("u1 sees null");
    expect(screensShown).toEqual(["u1 sees null", "u2 sees null", "u1 sees null"]);
  });

  it("doesn't show the app from memory left when the switch back lands before the other is ready", async () => {
    const { rerender } = render(app("u1"));
    await screen.findByText("u1 sees null");
    rerender(app("u2"));
    act(() => void queryClient.setQueryData(tasksKey, "u2-secret"));
    rerender(app("u1"));

    await waitFor(() => expect(screensShown).toHaveLength(2));
    expect(screensShown).toEqual(["u1 sees null", "u1 sees null"]);
  });

  it("shows the app at once when it mounts again for a running account", async () => {
    await startOfflineRuntime("u1", queryClient);
    render(app("u1"));
    expect(screen.getByText("u1 sees null")).toBeInTheDocument();
  });
});
