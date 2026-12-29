import { useSyncExternalStore } from "react";

import type { Theme } from "@/shared/types/theme";
import { STILL_THEMES } from "@/web/lib/theme-constants";

const query = "(prefers-reduced-motion: reduce)";

function subscribe(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(query);
  mql.addEventListener("change", callback);
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => {
    mql.removeEventListener("change", callback);
    observer.disconnect();
  };
}

function getSnapshot() {
  if (typeof window === "undefined") return false;
  const theme = document.documentElement.getAttribute("data-theme");
  return STILL_THEMES.includes(theme as Theme) || window.matchMedia(query).matches;
}

function getServerSnapshot() {
  return false;
}

/** True when the OS asks for reduced motion or the active theme is in STILL_THEMES. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
