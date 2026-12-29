import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_HEADER, WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import { AuthGuard } from "@/web/components/guards/AuthGuard";
import { GuestGuard } from "@/web/components/guards/GuestGuard";
import { useSignOut } from "@/web/components/sync/use-sign-out";
import { api } from "@/web/lib/api/client";
import { accountInUse } from "@/web/lib/offline/account";
import {
  activeOutbox,
  pendingWriteCount,
  startOfflineRuntime,
  stopOfflineRuntime,
} from "@/web/lib/offline/runtime";
import { sendWrite } from "@/web/lib/offline/send-write";

import { deleteUser, useSession } from "./auth-client";

const network = vi.hoisted(() => {
  const answer: typeof fetch = () => Promise.reject(new Error("no server yet"));
  const state = { answer };
  globalThis.fetch = (...args) => state.answer(...args);
  return state;
});

const SOON = { timeout: 3_000 };

const browser = {
  signedInAs: "ada" as string | null,
  accounts: new Set<string>(),
  sessionLookups: [] as (string | null)[],
  sessionLookupFails: false,
  sessionLookupTakesMs: 0,
};

const refusal = () =>
  Response.json(
    { error: "Signed in to a different account", code: WRITE_ERROR_CODES.accountMismatch },
    { status: 409 }
  );

async function server(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const { pathname } = new URL(input instanceof Request ? input.url : input, location.origin);
  const intendedFor = new Headers(init?.headers).get(ACCOUNT_HEADER);
  const { signedInAs } = browser;
  if (pathname === "/api/auth/get-session") {
    browser.sessionLookups.push(intendedFor);
    await new Promise((r) => setTimeout(r, browser.sessionLookupTakesMs));
    if (browser.sessionLookupFails) throw new TypeError("Failed to fetch");
  }
  if (signedInAs !== null && intendedFor !== null && intendedFor !== signedInAs) {
    return Promise.resolve(refusal());
  }
  switch (pathname) {
    case "/api/auth/get-session":
      return Promise.resolve(
        Response.json(
          signedInAs && {
            user: { id: signedInAs, name: signedInAs, email: `${signedInAs}@example.com` },
            session: {
              id: `session-${signedInAs}`,
              userId: signedInAs,
              expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            },
          }
        )
      );
    case "/api/auth/delete-user":
      if (signedInAs) browser.accounts.delete(signedInAs);
      browser.signedInAs = null;
      return Promise.resolve(Response.json({ success: true }));
    case "/api/auth/sign-out":
      browser.signedInAs = null;
      return Promise.resolve(Response.json({ success: true }));
    default:
      return Promise.resolve(
        signedInAs
          ? Response.json({ readAs: signedInAs })
          : Response.json({ error: "Unauthorized" }, { status: 401 })
      );
  }
}

function Account() {
  const { data } = useSession();
  const navigate = useNavigate();
  const { request, signingOut } = useSignOut(() => void navigate("/login"));
  return (
    <>
      <p>Signed in as {data?.user.name}</p>
      <button onClick={request}>{signingOut ? "Signing out" : "Sign out"}</button>
      <button onClick={() => void deleteUser()}>Delete account</button>
      <button onClick={() => void api.get("/api/workspaces").catch(() => undefined)}>Load</button>
    </>
  );
}

function PublicPage() {
  const { data } = useSession();
  return <p>Public page for {data?.user.name}</p>;
}

let queryClient: QueryClient;

const app = (path: string) => (
  <QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/"
          element={
            <AuthGuard>
              <Account />
            </AuthGuard>
          }
        />
        <Route path="/invite" element={<PublicPage />} />
        <Route
          path="/login"
          element={
            <GuestGuard>
              <p>Sign-in page</p>
            </GuestGuard>
          }
        />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);

const refreshSession = () =>
  act(async () => {
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "better-auth.message",
        newValue: JSON.stringify({ event: "session", data: { trigger: "test" } }),
      })
    );
    await new Promise((r) => setTimeout(r, 30));
  });

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  onlineManager.setOnline(true);
  Object.assign(browser, {
    signedInAs: "ada",
    accounts: new Set(["ada", "bob"]),
    sessionLookups: [],
    sessionLookupFails: false,
    sessionLookupTakesMs: 0,
  });
  network.answer = server;
  queryClient = new QueryClient();
});

afterEach(() => {
  act(() => stopOfflineRuntime());
});

async function openAsAda() {
  const { unmount } = render(app("/invite"));
  await refreshSession();
  await screen.findByText("Public page for ada");
  unmount();
  render(app("/"));
  await screen.findByText("Signed in as ada");
}

describe("a tab still showing an account another tab signed out of", () => {
  it.each(["Sign out", "Delete account", "Load"])(
    "“%s” leaves the signed-in account alone, and the tab ends up showing it",
    async (button) => {
      await openAsAda();
      browser.signedInAs = "bob";
      await userEvent.click(screen.getByRole("button", { name: button }));

      expect(await screen.findByText("Signed in as bob", undefined, SOON)).toBeInTheDocument();
      expect(browser.signedInAs).toBe("bob");
      expect([...browser.accounts]).toEqual(["ada", "bob"]);
      await waitFor(() => expect(accountInUse()).toBe("bob"));
      expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
    }
  );

  it("keeps the first account's queued writes on the device when the tab moves on", async () => {
    await openAsAda();
    act(() => onlineManager.setOnline(false));
    await act(() =>
      sendWrite({ method: "PATCH", path: "/api/tasks/t1", body: {}, label: "Rename" })
    );
    browser.signedInAs = "bob";
    act(() => onlineManager.setOnline(true));
    await screen.findByText("Signed in as bob", undefined, SOON);
    await waitFor(() => expect(pendingWriteCount()).toBe(0));

    await act(() => startOfflineRuntime("ada", queryClient));
    expect(await activeOutbox()?.list()).toMatchObject([{ path: "/api/tasks/t1" }]);
  });

  it("ends at the sign-in page when that other account has signed out too", async () => {
    await openAsAda();
    browser.signedInAs = "bob";
    network.answer = (...args) => {
      const response = server(...args);
      browser.signedInAs = null;
      return response;
    };
    await userEvent.click(screen.getByRole("button", { name: "Delete account" }));
    expect(await screen.findByText("Sign-in page", undefined, SOON)).toBeInTheDocument();
    expect([...browser.accounts]).toEqual(["ada", "bob"]);
  });

  it("gets there on the next request when asking who is signed in failed", async () => {
    await openAsAda();
    browser.signedInAs = "bob";
    browser.sessionLookupFails = true;
    await userEvent.click(screen.getByRole("button", { name: "Load" }));
    await waitFor(() => expect(browser.sessionLookups.length).toBeGreaterThan(1));

    browser.sessionLookupFails = false;
    await waitFor(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Load" }));
      expect(screen.getByText("Signed in as bob")).toBeInTheDocument();
    }, SOON);
  });
});

it("asks who is signed in without naming an account, so the question is never refused", async () => {
  await openAsAda();
  await refreshSession();
  expect(accountInUse()).toBe("ada");
  expect(browser.sessionLookups.length).toBeGreaterThan(1);
  expect(browser.sessionLookups.every((intendedFor) => intendedFor === null)).toBe(true);
});

it("signs out and deletes as before for the account that is signed in", async () => {
  await openAsAda();
  await userEvent.click(screen.getByRole("button", { name: "Delete account" }));
  expect(await screen.findByText("Sign-in page", undefined, SOON)).toBeInTheDocument();
  expect([...browser.accounts]).toEqual(["bob"]);
});

it("stays signed out, with nothing saved again, while the server is slow to say who is signed in", async () => {
  await openAsAda();
  browser.sessionLookupTakesMs = 300;
  await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByText("Sign-in page", undefined, SOON);
  await act(() => new Promise((r) => setTimeout(r, 400)));

  expect(screen.getByText("Sign-in page")).toBeInTheDocument();
  expect(accountInUse()).toBeNull();
  expect(await indexedDB.databases()).toEqual([]);
});

it("stops the first account's runtime on a page outside the guard too", async () => {
  await act(() => startOfflineRuntime("ada", queryClient));
  browser.signedInAs = "bob";
  render(app("/invite"));
  await refreshSession();
  await screen.findByText("Public page for bob");
  await waitFor(() => expect(accountInUse()).toBeNull());
  await expect(api.get("/api/invitations/t")).resolves.toEqual({ readAs: "bob" });
});
