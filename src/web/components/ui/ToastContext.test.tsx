import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";
import { Dialog } from "./Dialog";
import { DISMISS_ANIMATION_MS, ToastProvider, useToast } from "./ToastContext";

function TestHarness() {
  const { toast, dismiss } = useToast();
  return (
    <>
      <button
        onClick={() => {
          const id = toast("Hello toast");
          document.body.dataset.lastToastId = id;
        }}
      >
        Add toast
      </button>
      <button onClick={() => toast("Success toast", { variant: "success", title: "Done" })}>
        Add success toast
      </button>
      <button onClick={() => toast("Short toast", { duration: 1000 })}>Add short toast</button>
      <button
        onClick={() => {
          const id = document.body.dataset.lastToastId;
          if (id) dismiss(id);
        }}
      >
        Dismiss last
      </button>
    </>
  );
}

function renderWithProvider() {
  return render(
    <ToastProvider>
      <TestHarness />
    </ToastProvider>
  );
}

describe("ToastContext", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    delete document.body.dataset.lastToastId;
  });

  it("addToast adds a toast to the container", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add toast" }));

    expect(screen.getByText("Hello toast")).toBeInTheDocument();
  });

  it("toasts auto-dismiss after duration", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add short toast" }));
    expect(screen.getByText("Short toast")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000 + DISMISS_ANIMATION_MS + 100);
    });

    expect(screen.queryByText("Short toast")).not.toBeInTheDocument();
  });

  it("removeToast removes a specific toast", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add toast" }));
    expect(screen.getByText("Hello toast")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss last" }));

    act(() => {
      vi.advanceTimersByTime(DISMISS_ANIMATION_MS + 100);
    });

    expect(screen.queryByText("Hello toast")).not.toBeInTheDocument();
  });

  it("multiple toasts render simultaneously", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add toast" }));
    await user.click(screen.getByRole("button", { name: "Add success toast" }));

    expect(screen.getByText("Hello toast")).toBeInTheDocument();
    expect(screen.getByText("Success toast")).toBeInTheDocument();
  });

  it("toast container has correct ARIA attributes", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add toast" }));

    const toast = screen.getByRole("status");
    expect(toast).toHaveAttribute("aria-live", "polite");
  });

  it("renders toast with correct variant", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add success toast" }));

    const toast = screen.getByRole("status");
    expect(toast.className).toContain("bg-status-success-bg");
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("dismiss button on toast removes it", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProvider();

    await user.click(screen.getByRole("button", { name: "Add toast" }));
    expect(screen.getByText("Hello toast")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    act(() => {
      vi.advanceTimersByTime(DISMISS_ANIMATION_MS + 100);
    });

    expect(screen.queryByText("Hello toast")).not.toBeInTheDocument();
  });
});

describe("toasts over an open dialog", () => {
  let topLayer: Element[] = [];
  const enter = (element: Element) => {
    topLayer = [...topLayer.filter((other) => other !== element), element];
  };
  const leave = (element: Element) => {
    topLayer = topLayer.filter((other) => other !== element);
  };

  beforeEach(() => {
    topLayer = [];
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
      enter(this);
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
      leave(this);
    };
    HTMLElement.prototype.togglePopover = function (force) {
      if (force && !this.isConnected) throw new DOMException("not connected", "InvalidStateError");
      if (force) enter(this);
      else leave(this);
      this.style.display = force ? "flex" : "none";
      return !!force;
    };
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "togglePopover");
  });

  function Screen({
    editing = false,
    deleting = false,
  }: {
    editing?: boolean;
    deleting?: boolean;
  }) {
    const { toast } = useToast();
    const refuse = () =>
      toast("Not saved", { duration: 0, action: { label: "Copy my version", onClick: copy } });
    return (
      <>
        <button onClick={refuse}>Save from the page</button>
        {editing && (
          <Dialog open onClose={vi.fn()} aria-label="Task">
            <button onClick={refuse}>Save</button>
          </Dialog>
        )}
        <ConfirmDialog open={deleting} onClose={vi.fn()} onConfirm={refuse} title="Delete task">
          Sure?
        </ConfirmDialog>
      </>
    );
  }
  const copy = vi.fn();
  const page = (props = {}) => (
    <ToastProvider>
      <Screen {...props} />
    </ToastProvider>
  );
  const toastShown = () => screen.getByText("Not saved");
  const expectOnTop = () => expect(topLayer.at(-1)).toContainElement(toastShown());

  it("puts a toast on top, inside the dialog, where it can be read and reached by Tab", async () => {
    const user = userEvent.setup();
    render(page({ editing: true }));
    const save = screen.getByRole("button", { name: "Save" });
    await user.click(save);

    expect(screen.getByRole("dialog", { name: "Task" })).toContainElement(toastShown());
    expectOnTop();
    expect(save).toHaveFocus();

    await user.tab();
    expect(screen.getByRole("button", { name: "Copy my version" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(copy).toHaveBeenCalledOnce();
  });

  it("keeps a toast on top as dialogs open over it and close under it", async () => {
    const user = userEvent.setup();
    const { rerender } = render(page());
    await user.click(screen.getByRole("button", { name: "Save from the page" }));
    expectOnTop();

    rerender(page({ editing: true }));
    const task = screen.getByRole("dialog", { name: "Task" });
    expect(task).toContainElement(toastShown());
    expectOnTop();

    rerender(page({ editing: true, deleting: true }));
    expect(task).not.toContainElement(toastShown());
    expect(screen.getAllByRole("dialog").at(-1)).toContainElement(toastShown());
    expectOnTop();

    rerender(page({ editing: true }));
    expect(task).toContainElement(toastShown());
    rerender(page());
    expect(toastShown()).toBeInTheDocument();
    expectOnTop();
  });

  it("shows a toast raised in the same update that removes the open dialog", async () => {
    function DeleteWebhook() {
      const { toast } = useToast();
      const [asking, setAsking] = useState(true);
      const remove = () => {
        toast("Webhook deleted");
        setAsking(false);
      };
      return (
        asking && (
          <ConfirmDialog open onClose={vi.fn()} onConfirm={remove} title="Delete the webhook">
            Sure?
          </ConfirmDialog>
        )
      );
    }
    render(
      <ToastProvider>
        <DeleteWebhook />
      </ToastProvider>
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(topLayer.at(-1)).toContainElement(screen.getByText("Webhook deleted"));
  });

  it("moves the toasts out of a dialog the browser closes by itself", async () => {
    const user = userEvent.setup();
    render(page({ editing: true }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const dialog = screen.getByRole<HTMLDialogElement>("dialog", { name: "Task" });
    act(() => {
      dialog.close();
      dialog.dispatchEvent(new Event("close"));
    });
    expect(dialog).not.toContainElement(toastShown());
    expectOnTop();
  });
});

describe("a toast reached by keyboard", () => {
  it("stays while focus is in it, and leaves after its time once focus moves on", () => {
    vi.useFakeTimers();
    renderWithProvider();
    act(() => screen.getByRole("button", { name: "Add short toast" }).click());
    const toast = screen.getByRole("status");

    act(() => within(toast).getByRole("button", { name: "Dismiss" }).focus());
    act(() => void vi.advanceTimersByTime(60_000));
    expect(toast).toBeInTheDocument();

    act(() => screen.getByRole("button", { name: "Add toast" }).focus());
    act(() => void vi.advanceTimersByTime(999));
    expect(toast).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1 + DISMISS_ANIMATION_MS));
    expect(toast).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
