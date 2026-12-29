import { type RefObject, useEffect } from "react";

const OPEN_PICKER = '[aria-haspopup][aria-expanded="true"]';

function frontWindow({ target }: KeyboardEvent): Element | null {
  const around = target instanceof Element ? target.closest("dialog[open]") : null;
  return around ?? [...document.querySelectorAll("dialog[open]")].at(-1) ?? null;
}

export function useInnermostEscape(view: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const whereIsPicker = (event: KeyboardEvent): "in front" | "behind" | null => {
      const front = event.key === "Escape" && frontWindow(event);
      const open = [...(view.current?.querySelectorAll(OPEN_PICKER) ?? [])];
      if (!front || open.length === 0) return null;
      return open.some((picker) => picker.closest("dialog") === front) ? "in front" : "behind";
    };
    const keepWindow = (event: KeyboardEvent) => {
      if (whereIsPicker(event) === "in front") event.preventDefault();
    };
    const keepPicker = (event: KeyboardEvent) => {
      if (whereIsPicker(event) === "behind") event.stopPropagation();
    };

    window.addEventListener("keydown", keepWindow, { capture: true });
    // Not on document or window: open pickers close from their own listener on document.
    document.documentElement.addEventListener("keydown", keepPicker);
    return () => {
      window.removeEventListener("keydown", keepWindow, { capture: true });
      document.documentElement.removeEventListener("keydown", keepPicker);
    };
  }, [view]);
}
