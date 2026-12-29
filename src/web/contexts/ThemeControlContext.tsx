import { createContext, type ReactNode, useContext } from "react";

import type { Theme } from "@/shared/types/theme";

export interface ThemeControlValue {
  scope: "workspace" | "project";
  canEdit: boolean;
  effectiveTheme: Theme;
  setTheme: (theme: Theme | null) => void;
  hasProjectOverride: boolean;
  isPending: boolean;
}

const ThemeControlContext = createContext<ThemeControlValue | null>(null);

interface ThemeControlProviderProps {
  value: ThemeControlValue;
  children: ReactNode;
}

export function ThemeControlProvider({ value, children }: ThemeControlProviderProps) {
  return <ThemeControlContext.Provider value={value}>{children}</ThemeControlContext.Provider>;
}

export function useThemeControl(): ThemeControlValue | null {
  return useContext(ThemeControlContext);
}

type ThemeOverrideSetter = (override: ThemeControlValue | null) => void;

const ThemeOverrideContext = createContext<ThemeOverrideSetter | null>(null);

export function useSetThemeOverride(): ThemeOverrideSetter | null {
  return useContext(ThemeOverrideContext);
}

interface ThemeOverrideProviderProps {
  children: ReactNode;
  onOverride: ThemeOverrideSetter;
}

export function ThemeOverrideProvider({ children, onOverride }: ThemeOverrideProviderProps) {
  return (
    <ThemeOverrideContext.Provider value={onOverride}>{children}</ThemeOverrideContext.Provider>
  );
}
