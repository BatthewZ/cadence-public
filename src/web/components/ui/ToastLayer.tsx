import { type ReactNode, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useTopDialog } from "./ToastsAboveDialogs";

const hasPopovers = () => "togglePopover" in HTMLElement.prototype;

function createLayer() {
  const layer = document.createElement("div");
  layer.className =
    "pointer-events-none fixed top-auto right-r4 bottom-r4 left-auto z-50 m-0 flex flex-col gap-r5 overflow-visible border-0 bg-transparent p-0";
  if (hasPopovers()) layer.setAttribute("popover", "manual");
  return layer;
}

function raise(layer: HTMLElement) {
  if (!hasPopovers()) return;
  // Not left where it is: its dialog may have been removed in this same update, and a detached popover throws.
  if (!layer.isConnected) document.body.appendChild(layer);
  layer.togglePopover(false);
  layer.togglePopover(true);
}

export function ToastLayer({
  newest,
  children,
}: {
  newest: string | undefined;
  children: ReactNode;
}) {
  const [layer] = useState(createLayer);
  const dialog = useTopDialog();

  useLayoutEffect(() => {
    // Not always document.body: a modal dialog makes everything outside itself inert.
    (dialog ?? document.body).appendChild(layer);
    return () => void layer.remove();
  }, [dialog, layer]);

  useLayoutEffect(() => {
    if (newest) raise(layer);
  }, [dialog, layer, newest]);

  return createPortal(children, layer);
}
