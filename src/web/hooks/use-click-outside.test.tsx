import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useClickOutside } from "./use-click-outside";

function TestComponent({ handler, enabled = true }: { handler: () => void; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, handler, enabled);
  return (
    <div>
      <div ref={ref} data-testid="inside">
        Inside
      </div>
      <div data-testid="outside">Outside</div>
    </div>
  );
}

function DialogWrappedComponent({ handler }: { handler: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, handler, true);
  return (
    <dialog open>
      <div ref={ref} data-testid="dropdown">
        Dropdown
      </div>
      <div data-testid="dialog-elsewhere">Elsewhere in dialog</div>
    </dialog>
  );
}

describe("useClickOutside", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(performance.now());
      return 0;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls handler when clicking outside the ref element", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    fireEvent.click(screen.getByTestId("outside"));

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not call handler when clicking inside the ref element", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    fireEvent.click(screen.getByTestId("inside"));

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not call handler when enabled is false", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} enabled={false} />);

    fireEvent.click(screen.getByTestId("outside"));

    expect(handler).not.toHaveBeenCalled();
  });

  it("cleans up listeners on unmount", () => {
    const handler = vi.fn();
    const { unmount } = render(<TestComponent handler={handler} />);

    unmount();

    fireEvent.click(document.body);

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not call handler when click target is removed from DOM during event", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    const inside = screen.getByTestId("inside");
    const ephemeral = document.createElement("button");
    inside.appendChild(ephemeral);

    inside.removeChild(ephemeral);
    fireEvent.click(ephemeral);

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not call handler when a press starts inside and releases outside (drag-to-select)", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    fireEvent.mouseDown(screen.getByTestId("inside"));
    fireEvent.click(screen.getByTestId("outside"));

    expect(handler).not.toHaveBeenCalled();
  });

  it("still calls handler for a genuine outside press-and-click", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    fireEvent.mouseDown(screen.getByTestId("outside"));
    fireEvent.click(screen.getByTestId("outside"));

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not call handler when clicking inside a floating-ui portal", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    const portal = document.createElement("div");
    portal.setAttribute("data-floating-ui-portal", "");
    const portalChild = document.createElement("button");
    portal.appendChild(portalChild);
    document.body.appendChild(portal);

    fireEvent.click(portalChild);

    expect(handler).not.toHaveBeenCalled();

    document.body.removeChild(portal);
  });

  it("does not call handler when clicking inside an open dialog mounted outside the ref", () => {
    const handler = vi.fn();
    render(<TestComponent handler={handler} />);

    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    const dialogText = document.createElement("p");
    dialogText.textContent = "Are you sure? This cannot be undone.";
    dialog.appendChild(dialogText);
    document.body.appendChild(dialog);

    fireEvent.click(dialogText);

    expect(handler).not.toHaveBeenCalled();

    document.body.removeChild(dialog);
  });

  it("still calls handler when clicking elsewhere in a dialog that wraps the ref", () => {
    const handler = vi.fn();
    render(<DialogWrappedComponent handler={handler} />);

    fireEvent.click(screen.getByTestId("dialog-elsewhere"));

    expect(handler).toHaveBeenCalledTimes(1);
  });
});
