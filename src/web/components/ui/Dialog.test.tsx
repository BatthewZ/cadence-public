import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { Dialog } from "./Dialog";

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

function renderDialog(props: { open?: boolean; onClose?: () => void; className?: string } = {}) {
  const { open = false, onClose = vi.fn(), ...rest } = props;
  return {
    onClose,
    ...render(
      <Dialog open={open} onClose={onClose} {...rest}>
        <h2>Dialog Title</h2>
        <p>Dialog description text</p>
      </Dialog>
    ),
  };
}

describe("Dialog", () => {
  it("does not render content when open is false", () => {
    renderDialog({ open: false });

    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(dialog).not.toHaveAttribute("open");
  });

  it("renders content when open is true", () => {
    renderDialog({ open: true });

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("open");
    expect(screen.getByText("Dialog Title")).toBeInTheDocument();
    expect(screen.getByText("Dialog description text")).toBeInTheDocument();
  });

  it("calls onClose when Escape key is pressed", () => {
    const onClose = vi.fn();

    renderDialog({ open: true, onClose });

    const dialog = screen.getByRole("dialog");

    const cancelEvent = new Event("cancel", { bubbles: false, cancelable: true });
    dialog.dispatchEvent(cancelEvent);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open when a file chooser opened from it is dismissed", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose}>
        <input type="file" aria-label="Attach" />
      </Dialog>
    );
    const dismissed = new Event("cancel", { bubbles: true });
    screen.getByLabelText("Attach").dispatchEvent(dismissed);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveAttribute("open");
  });

  it("has role='dialog' (native dialog element)", () => {
    renderDialog({ open: true });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("forwards className to dialog element", () => {
    renderDialog({ open: true, className: "custom-dialog" });

    expect(screen.getByRole("dialog")).toHaveClass("custom-dialog");
  });

  it("opens and closes when open prop changes", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open={false} onClose={onClose}>
        <p>Content</p>
      </Dialog>
    );

    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(dialog).not.toHaveAttribute("open");

    rerender(
      <Dialog open={true} onClose={onClose}>
        <p>Content</p>
      </Dialog>
    );

    expect(dialog).toHaveAttribute("open");

    rerender(
      <Dialog open={false} onClose={onClose}>
        <p>Content</p>
      </Dialog>
    );

    expect(dialog).not.toHaveAttribute("open");
  });

  it("renders children inside the dialog", () => {
    render(
      <Dialog open={true} onClose={vi.fn()}>
        <h2>My Title</h2>
        <p>Some description</p>
        <button>Close</button>
      </Dialog>
    );

    expect(screen.getByRole("heading", { name: "My Title" })).toBeInTheDocument();
    expect(screen.getByText("Some description")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("prevents default on cancel event so browser does not close dialog", () => {
    renderDialog({ open: true });

    const dialog = screen.getByRole("dialog");
    const cancelEvent = new Event("cancel", { bubbles: false, cancelable: true });
    dialog.dispatchEvent(cancelEvent);

    expect(cancelEvent.defaultPrevented).toBe(true);
  });
});

describe("Dialog dismissal by mouse", () => {
  const INSIDE = { clientX: 300, clientY: 300 };
  const PADDING = { clientX: 102, clientY: 102 };
  const BACKDROP = { clientX: 700, clientY: 300 };
  const onClose = vi.fn();
  const form = () => (
    <Dialog open onClose={() => void onClose()}>
      <input aria-label="Name" />
    </Dialog>
  );

  function openForm() {
    const { rerender } = render(form());
    const dialog = screen.getByRole("dialog");
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 400, 400));
    return { dialog, input: screen.getByLabelText("Name"), rerender: () => rerender(form()) };
  }

  beforeEach(() => {
    onClose.mockClear();
  });

  it("closes when the backdrop is clicked", () => {
    const { dialog } = openForm();
    fireEvent.mouseDown(dialog, BACKDROP);
    fireEvent.click(dialog, BACKDROP);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays open when text is selected from a field out onto the backdrop", () => {
    const { dialog, input, rerender } = openForm();
    fireEvent.mouseDown(input, INSIDE);
    rerender();
    fireEvent.click(dialog, BACKDROP);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(dialog, BACKDROP);
    fireEvent.click(dialog, BACKDROP);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ["starts on the dialog's own padding and ends on the backdrop", PADDING, BACKDROP],
    ["starts on the backdrop and ends inside", BACKDROP, INSIDE],
    ["stays on the dialog's own padding", PADDING, PADDING],
  ])("stays open when a press %s", (_, down, up) => {
    const { dialog } = openForm();
    fireEvent.mouseDown(dialog, down);
    fireEvent.click(dialog, up);
    expect(onClose).not.toHaveBeenCalled();
  });
});
