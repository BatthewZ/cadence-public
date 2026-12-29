import { useSyncExternalStore } from "react";

const openDialogs: HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

const tellListeners = () => listeners.forEach((listener) => listener());
const topDialog = () => openDialogs.at(-1) ?? null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function keepToastsAbove(dialog: HTMLDialogElement): () => void {
  const leave = () => {
    const index = openDialogs.lastIndexOf(dialog);
    if (index === -1) return;
    openDialogs.splice(index, 1);
    dialog.removeEventListener("close", leave);
    tellListeners();
  };
  openDialogs.push(dialog);
  dialog.addEventListener("close", leave);
  tellListeners();
  return leave;
}

export const useTopDialog = () => useSyncExternalStore(subscribe, topDialog);
