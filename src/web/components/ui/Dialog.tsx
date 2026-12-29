import { type ComponentPropsWithRef, forwardRef, useEffect, useMemo, useRef } from "react";

import { mergeRefs } from "@/web/util/merge-refs";
import { cn } from "@/web/util/style/style";

import { keepToastsAbove } from "./ToastsAboveDialogs";

type DialogProps = {
  open: boolean;
  onClose: () => void;
} & Omit<ComponentPropsWithRef<"dialog">, "open">;

function isOnBackdrop(event: MouseEvent, dialog: HTMLDialogElement) {
  if (event.target !== dialog) return false;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  return !(x > left && x < right && y > top && y < bottom);
}

export const Dialog = forwardRef<HTMLDialogElement, DialogProps>(function Dialog(
  { open, onClose, className, children, ...props },
  forwardedRef
) {
  const innerRef = useRef<HTMLDialogElement>(null);
  const pressStartedInside = useRef(false);
  const mergedRef = useMemo(() => mergeRefs(forwardedRef, innerRef), [forwardedRef]);

  useEffect(() => {
    const dialog = innerRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    if (open) return keepToastsAbove(dialog);
  }, [open]);

  useEffect(() => {
    const dialog = innerRef.current;
    if (!dialog) return;

    const handleCancel = (e: Event) => {
      if (e.target !== dialog) return;
      e.preventDefault();
      onClose();
    };

    const handlePress = (e: MouseEvent) => {
      pressStartedInside.current = !isOnBackdrop(e, dialog);
    };

    const handleClick = (e: MouseEvent) => {
      if (!pressStartedInside.current && isOnBackdrop(e, dialog)) onClose();
      pressStartedInside.current = false;
    };

    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("mousedown", handlePress);
    dialog.addEventListener("click", handleClick);
    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("mousedown", handlePress);
      dialog.removeEventListener("click", handleClick);
    };
  }, [onClose]);

  return (
    <dialog
      ref={mergedRef}
      className={cn(
        "no-body-scroll bg-surface-0 rounded-lg shadow-lg p-r2 animate-fade-in max-w-[40rem] w-full m-auto",
        "backdrop:bg-black/50",
        className
      )}
      {...props}
    >
      {children}
    </dialog>
  );
});
