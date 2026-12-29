import { captureInstallPrompt } from "./install";
import { registerServiceWorker } from "./sw";

export function bootPwa({ registerWorker }: { registerWorker: boolean }): void {
  captureInstallPrompt();
  if (registerWorker) registerServiceWorker();
}

export { type Install, type UpdatePrompt, useInstall, useUpdatePrompt } from "./hooks";
export type { InstallHelp, InstallOutcome } from "./install";
export { requestPersistentStorage } from "./persist";
