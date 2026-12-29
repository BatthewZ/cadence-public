import { useCallback, useEffect, useSyncExternalStore } from "react";

import { type Theme, THEMES } from "@/shared/types/theme";

export { THEMES };

export const STORAGE_KEY = "theme";

function getSnapshot(): Theme {
  const attr = document.documentElement.getAttribute("data-theme");
  return THEMES.includes(attr as Theme) ? (attr as Theme) : "default";
}

function getServerSnapshot(): Theme {
  return "default";
}

function subscribe(callback: () => void) {
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.attributeName === "data-theme") {
        callback();
        break;
      }
    }
  });
  observer.observe(document.documentElement, { attributes: true });
  return () => observer.disconnect();
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setTheme = useCallback((next: Theme) => {
    if (next === "default") {
      document.documentElement.removeAttribute("data-theme");
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // localStorage throws in private browsing and when it is full.
      }
    } else {
      document.documentElement.setAttribute("data-theme", next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // localStorage throws in private browsing and when it is full.
      }
    }
  }, []);

  return { theme, setTheme, themes: THEMES };
}

export function useThemeApplication(
  workspaceTheme: string | null | undefined,
  projectTheme: string | null | undefined
): Theme {
  const raw = projectTheme ?? workspaceTheme ?? "default";
  const effective: Theme = THEMES.includes(raw as Theme) ? (raw as Theme) : "default";

  useEffect(() => {
    if (effective === "default") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", effective);
    }
    try {
      if (effective === "default") {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, effective);
      }
    } catch {
      // localStorage throws in private browsing and when it is full.
    }
  }, [effective]);

  return effective;
}

export function useThemePreview(previewTheme: Theme | null, active: boolean) {
  useEffect(() => {
    if (!active || previewTheme === null) return;

    const previous = document.documentElement.getAttribute("data-theme") ?? null;

    if (previewTheme === "default") {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.setAttribute("data-theme", previewTheme);
    }

    return () => {
      if (previous === null) {
        document.documentElement.removeAttribute("data-theme");
      } else {
        document.documentElement.setAttribute("data-theme", previous);
      }
    };
  }, [previewTheme, active]);
}

export type { Theme };
