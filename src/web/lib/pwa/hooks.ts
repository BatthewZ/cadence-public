import { useMemo, useSyncExternalStore } from "react";

import {
  currentInstallHelp,
  type InstallHelp,
  type InstallOutcome,
  installState,
  promptInstall,
} from "./install";
import { applyUpdate, dismissUpdate, updateReady } from "./sw";

export interface UpdatePrompt {
  ready: boolean;
  apply: () => void;
  dismiss: () => void;
}

export function useUpdatePrompt(): UpdatePrompt {
  const ready = useSyncExternalStore(updateReady.subscribe, updateReady.get);
  return { ready, apply: applyUpdate, dismiss: dismissUpdate };
}

export interface Install {
  available: boolean;
  installed: boolean;
  install: () => Promise<InstallOutcome>;
  help: InstallHelp;
}

export function useInstall(): Install {
  const { canPrompt, installed } = useSyncExternalStore(installState.subscribe, installState.get);
  const help = useMemo(() => currentInstallHelp(), []);
  return { available: canPrompt, installed, install: promptInstall, help };
}
