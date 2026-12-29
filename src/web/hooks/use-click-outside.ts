import { useEffect, useRef } from "react";

function findAncestorOrSelf<T extends Node>(node: Node, predicate: (n: Node) => n is T): T | null {
  let current: Node | null = node;
  while (current) {
    if (predicate(current)) return current;
    current = current.parentNode;
  }
  return null;
}

function isInsideFloatingPortal(node: Node): boolean {
  return (
    findAncestorOrSelf(
      node,
      (n): n is HTMLElement => n instanceof HTMLElement && n.hasAttribute("data-floating-ui-portal")
    ) !== null
  );
}

function getEnclosingOpenDialog(node: Node): HTMLDialogElement | null {
  return findAncestorOrSelf(
    node,
    (n): n is HTMLDialogElement => n instanceof HTMLDialogElement && n.open
  );
}

function isInsideAriaController(node: Node, controlledId: string): boolean {
  return (
    findAncestorOrSelf(
      node,
      (n): n is HTMLElement =>
        n instanceof HTMLElement && n.getAttribute("aria-controls") === controlledId
    ) !== null
  );
}

export function useClickOutside(
  ref: React.RefObject<Element | null>,
  handler: () => void,
  enabled = true
) {
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!enabled) return;

    let pressStartTarget: Node | null = null;
    const recordPressStart = (event: MouseEvent | TouchEvent) => {
      pressStartTarget = event.target as Node;
    };

    const listener = (event: MouseEvent | TouchEvent) => {
      const downTarget = pressStartTarget;
      pressStartTarget = null;

      const target = event.target as Node;
      if (!ref.current || ref.current.contains(target)) return;
      if (downTarget && ref.current.contains(downTarget)) return;
      if (!target.isConnected) return;
      if (isInsideFloatingPortal(target)) return;
      const enclosingDialog = getEnclosingOpenDialog(target);
      if (enclosingDialog && !enclosingDialog.contains(ref.current)) return;
      const panelId = ref.current.id;
      if (panelId && isInsideAriaController(target, panelId)) return;
      handlerRef.current();
    };

    const frameId = requestAnimationFrame(() => {
      document.addEventListener("mousedown", recordPressStart);
      document.addEventListener("touchstart", recordPressStart);
      document.addEventListener("click", listener);
      document.addEventListener("touchend", listener);
    });

    return () => {
      cancelAnimationFrame(frameId);
      document.removeEventListener("mousedown", recordPressStart);
      document.removeEventListener("touchstart", recordPressStart);
      document.removeEventListener("click", listener);
      document.removeEventListener("touchend", listener);
    };
  }, [ref, enabled]);
}
