import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  pendingWriteCount,
  startOfflineRuntime,
  stopOfflineRuntime,
} from "@/web/lib/offline/runtime";
import { sendWrite } from "@/web/lib/offline/send-write";

import { SyncStatusBadge } from "./SyncStatusBadge";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

let storage: IDBFactory;
let sent: string[];
const queryClient = new QueryClient();

const brokenStorage = {
  open: () => {
    throw new DOMException("Internal error opening backing store", "UnknownError");
  },
};

const edit = (name: string) =>
  sendWrite({ method: "PATCH", path: `/api/tasks/${name}`, body: {}, label: `Rename ${name}` });

async function restart() {
  await act(async () => {
    stopOfflineRuntime();
    await new Promise((r) => setTimeout(r, 20));
    await startOfflineRuntime("ada", queryClient);
  });
}

const goOnline = (online: boolean) => act(() => onlineManager.setOnline(online));

function badge(name: string | RegExp) {
  return within(screen.getByRole("status", { name: "Sync status" })).getByRole("button", { name });
}

async function confirm(title: string, action: string) {
  const dialog = screen.getByText(title).closest("dialog");
  if (!dialog) throw new Error(`no dialog titled ${title}`);
  expect(dialog).toHaveAttribute("open");
  await userEvent.click(within(dialog).getByRole("button", { name: action, hidden: true }));
}

const renderBadge = () =>
  render(
    <MemoryRouter>
      <SyncStatusBadge />
    </MemoryRouter>
  );

beforeEach(() => {
  localStorage.clear();
  storage = new IDBFactory();
  sent = [];
  vi.stubGlobal("indexedDB", storage);
  vi.stubGlobal("fetch", (path: string) => {
    sent.push(path);
    return Promise.resolve(Response.json({}));
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  onlineManager.setOnline(true);
});

afterEach(() => {
  act(() => stopOfflineRuntime());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  goOnline(true);
});

it("says so when the storage stops working in a running tab", async () => {
  await restart();
  renderBadge();
  expect(screen.queryByRole("status", { name: "Sync status" })).not.toBeInTheDocument();
  vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
    throw new DOMException("disk full", "QuotaExceededError");
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await act(() => edit("a"));
  expect(badge("Offline saving is off")).toBeInTheDocument();
});

describe("when this device's storage can't be opened", () => {
  beforeEach(async () => {
    await startOfflineRuntime("ada", queryClient);
    onlineManager.setOnline(false);
    await edit("stored");
    onlineManager.setOnline(true);
    stopOfflineRuntime();
    vi.stubGlobal("indexedDB", brokenStorage);
    await restart();
    renderBadge();
  });

  it("says so in one message, online and offline", async () => {
    await userEvent.click(badge("Offline saving is off"));
    const message =
      "Offline saving is off in this tab.Anything saved earlier is still on this device.";
    expect(screen.getByRole("dialog", { name: "Unsynced changes" })).toHaveTextContent(message);
    expect(screen.queryByText("No unsynced changes.")).not.toBeInTheDocument();
    goOnline(false);
    expect(badge("Offline saving is off")).toBeInTheDocument();
  });

  describe("and works again after a newer edit was sent", () => {
    beforeEach(async () => {
      await act(() => edit("direct"));
      sent = [];
      vi.stubGlobal("indexedDB", storage);
      await restart();
      await act(() => edit("newer"));
      await userEvent.click(badge("Decide on saved changes"));
    });

    it("lists them and sends them first when asked", async () => {
      const [stored, newer] = await screen.findAllByRole("listitem");
      expect(stored).toHaveTextContent("Rename stored");
      expect(stored).not.toHaveTextContent("kept");
      expect(newer).toHaveTextContent(/Rename newer.*kept/);
      expect(screen.queryByRole("button", { name: "Retry now" })).not.toBeInTheDocument();
      expect(sent).toEqual([]);
      await userEvent.click(screen.getByRole("button", { name: "Send them" }));
      await vi.waitFor(() => expect(sent).toEqual(["/api/tasks/stored", "/api/tasks/newer"]));
    });

    it("deletes them only after confirming, and sends the newer ones", async () => {
      await userEvent.click(screen.getByRole("button", { name: "Discard them" }));
      expect(pendingWriteCount()).toBe(2);
      await confirm("Discard the saved changes?", "Discard");
      await vi.waitFor(() => expect(sent).toEqual(["/api/tasks/newer"]));
    });
  });
});
