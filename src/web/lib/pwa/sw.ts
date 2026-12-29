import { Workbox } from "workbox-window";

import { type ExternalValue, observable } from "./observable";

const ready = observable(false);
export const updateReady: ExternalValue<boolean> = ready;

let workbox: Workbox | null = null;
let waitingTookOver = false;

export const UPDATE_CHECK_MS = 60 * 60 * 1000;

function markWaiting(): void {
  waitingTookOver = false;
  ready.set(true);
}

function watchDeploys(reg: ServiceWorkerRegistration): void {
  reg.addEventListener("updatefound", () => {
    const sw = reg.installing;
    sw?.addEventListener("statechange", () => {
      if (sw.state === "installed" && reg.active && reg.waiting === sw) markWaiting();
    });
  });
}

export function registerServiceWorker(url = "/sw.js"): void {
  if (workbox || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const wb = new Workbox(url, { scope: "/" });
  workbox = wb;
  wb.addEventListener("waiting", markWaiting);
  wb.addEventListener("controlling", () => {
    waitingTookOver = true;
  });
  wb.register().then(
    (reg) => {
      if (reg) watchDeploys(reg);
    },
    (error: unknown) => {
      console.warn("Service worker registration failed", error);
    }
  );
  const check = () => {
    wb.update().catch(() => undefined);
  };
  window.setInterval(check, UPDATE_CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
}

export function applyUpdate(): void {
  const wb = workbox;
  if (!wb) return;
  if (waitingTookOver) {
    window.location.reload();
    return;
  }
  wb.addEventListener("controlling", () => window.location.reload());
  wb.messageSkipWaiting();
}

export function dismissUpdate(): void {
  ready.set(false);
}
