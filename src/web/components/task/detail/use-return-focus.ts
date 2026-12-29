import { type RefObject, useEffect, useRef, useState } from "react";

function takesFocus(element: Element | null): boolean {
  if (!(element instanceof HTMLElement) || !element.isConnected) return false;
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

export function useReturnFocus(view: RefObject<HTMLElement | null>, shownTaskId?: string): void {
  const [focusedBefore] = useState(() => document.activeElement);
  const lastOutside = useRef(focusedBefore);
  const openers = useRef<(Element | null)[]>([]);

  useEffect(() => {
    const opener = lastOutside.current;
    const earlier = openers.current.filter((e) => e?.isConnected && e !== opener);
    openers.current = [opener, ...earlier];
  }, [shownTaskId]);

  useEffect(() => {
    const remember = ({ target }: FocusEvent) => {
      if (target instanceof Element && !view.current?.contains(target)) {
        lastOutside.current = target;
      }
    };
    document.addEventListener("focusin", remember);

    return () => {
      document.removeEventListener("focusin", remember);
      const { activeElement } = document;
      const isFocusLost = !activeElement || activeElement === document.body;
      if (isFocusLost) openers.current.some(takesFocus);
    };
  }, [view]);
}
