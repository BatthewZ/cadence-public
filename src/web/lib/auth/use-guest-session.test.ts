import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockUseSession = vi.fn();

vi.mock("./auth-client", () => ({
  useSession: (): unknown => mockUseSession(),
}));

import { useGuestSession } from "./use-guest-session";

describe("useGuestSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks for the loader while the session is unknown on first load", () => {
    mockUseSession.mockReturnValue({ data: null, isPending: true });

    const { result } = renderHook(() => useGuestSession());

    expect(result.current.showInitialLoader).toBe(true);
    expect(result.current.session).toBeNull();
  });

  it("does not ask for the loader again once the session has resolved", () => {
    mockUseSession.mockReturnValue({ data: null, isPending: false });
    const { result, rerender } = renderHook(() => useGuestSession());
    expect(result.current.showInitialLoader).toBe(false);

    mockUseSession.mockReturnValue({ data: null, isPending: true });
    rerender();

    expect(result.current.showInitialLoader).toBe(false);
  });

  it("reports a session that appears during a refetch", () => {
    mockUseSession.mockReturnValue({ data: null, isPending: false });
    const { result, rerender } = renderHook(() => useGuestSession());

    mockUseSession.mockReturnValue({ data: { user: { id: "1" } }, isPending: true });
    rerender();

    expect(result.current.session).toEqual({ user: { id: "1" } });
    expect(result.current.showInitialLoader).toBe(false);
  });

  it("tracks resolution per mount, not globally", () => {
    mockUseSession.mockReturnValue({ data: null, isPending: false });
    renderHook(() => useGuestSession());

    mockUseSession.mockReturnValue({ data: null, isPending: true });
    const { result } = renderHook(() => useGuestSession());

    expect(result.current.showInitialLoader).toBe(true);
  });
});
