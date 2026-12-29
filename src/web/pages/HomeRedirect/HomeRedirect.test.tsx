import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SessionState = { data: { user: { id: string } } | null; isPending: boolean };

const mockSession: { value: SessionState } = {
  value: { data: null, isPending: true },
};

vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => mockSession.value,
}));

vi.mock("@/web/pages/Landing/Landing", () => ({
  default: () => <div data-testid="landing">Landing page</div>,
}));

import { HomeRedirect } from "./HomeRedirect";

function App() {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/workspaces" element={<div data-testid="workspaces" />} />
        <Route path="/w/:slug/dashboard" element={<div data-testid="dashboard" />} />
      </Routes>
    </MemoryRouter>
  );
}

function renderHome() {
  return render(<App />);
}

describe("HomeRedirect", () => {
  beforeEach(() => {
    localStorage.clear();
    mockSession.value = { data: null, isPending: true };
  });

  it("shows the loader only until the session first resolves", async () => {
    const { rerender } = renderHome();

    expect(screen.queryByTestId("landing")).toBeNull();

    mockSession.value = { data: null, isPending: false };
    rerender(<App />);

    expect(await screen.findByTestId("landing")).toBeInTheDocument();
  });

  it("keeps the landing page mounted across a background session refetch", async () => {
    mockSession.value = { data: null, isPending: false };
    const { rerender } = renderHome();

    const landing = await screen.findByTestId("landing");

    mockSession.value = { data: null, isPending: true };
    rerender(<App />);

    expect(screen.getByTestId("landing")).toBe(landing);
  });

  it("sends a signed-in visitor to their last workspace", async () => {
    localStorage.setItem("lastWorkspaceSlug", "acme");
    mockSession.value = { data: { user: { id: "user-1" } }, isPending: false };

    renderHome();

    await waitFor(() => {
      expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    });
  });

  it("sends a signed-in visitor with no remembered workspace to the picker", async () => {
    mockSession.value = { data: { user: { id: "user-1" } }, isPending: false };

    renderHome();

    await waitFor(() => {
      expect(screen.getByTestId("workspaces")).toBeInTheDocument();
    });
  });

  it("redirects as soon as a session appears mid-refetch", async () => {
    mockSession.value = { data: null, isPending: false };
    const { rerender } = renderHome();
    await screen.findByTestId("landing");

    mockSession.value = { data: { user: { id: "user-1" } }, isPending: true };
    rerender(<App />);

    await waitFor(() => {
      expect(screen.getByTestId("workspaces")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("landing")).toBeNull();
  });
});
