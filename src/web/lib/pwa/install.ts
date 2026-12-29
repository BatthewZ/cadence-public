import { type ExternalValue, observable } from "./observable";

export interface InstallState {
  canPrompt: boolean;
  installed: boolean;
}

export interface InstallHelp {
  title: string;
  steps: string[];
}

export type InstallOutcome = "accepted" | "dismissed" | "unavailable";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true || window.matchMedia?.("(display-mode: standalone)")?.matches === true
  );
}

let deferred: BeforeInstallPromptEvent | null = null;
const state = observable<InstallState>({ canPrompt: false, installed: false });
export const installState: ExternalValue<InstallState> = state;
let capturing = false;

export function captureInstallPrompt(): void {
  if (capturing || typeof window === "undefined") return;
  capturing = true;
  state.set({ canPrompt: false, installed: isStandalone() });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    state.set({ canPrompt: true, installed: false });
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    state.set({ canPrompt: false, installed: true });
  });
}

export async function promptInstall(): Promise<InstallOutcome> {
  const e = deferred;
  if (!e) return "unavailable";
  deferred = null;
  state.set({ ...state.get(), canPrompt: false });
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    if (outcome === "accepted") state.set({ canPrompt: false, installed: true });
    return outcome;
  } catch {
    // a prompt the browser has already used throws; the caller shows the manual steps.
    return "unavailable";
  }
}

const IOS_DEVICE = /iPad|iPhone|iPod/;
const OTHER_IOS_BROWSER = /CriOS|FxiOS|EdgiOS/;

function isIos(ua: string, touchPoints: number): boolean {
  return IOS_DEVICE.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

export function isIosSafari(ua: string, touchPoints: number): boolean {
  return isIos(ua, touchPoints) && /Safari/.test(ua) && !OTHER_IOS_BROWSER.test(ua);
}

export function installHelp(env: {
  ua: string;
  secure: boolean;
  touchPoints: number;
}): InstallHelp {
  const { ua, secure, touchPoints } = env;
  const iOS = isIos(ua, touchPoints);
  if (!secure) {
    return {
      title: "Install from the live site",
      steps: [
        "Installing needs a secure (https) address, and this one isn't.",
        "Open Cadence at its https:// address on this device, then choose Install app again.",
      ],
    };
  }
  if (iOS && !isIosSafari(ua, touchPoints)) {
    return {
      title: "Install with Safari",
      steps: ["Open this page in Safari.", "Tap Share, then Add to Home Screen."],
    };
  }
  if (iOS) {
    return { title: "Add to Home Screen", steps: ["Tap Share.", "Choose Add to Home Screen."] };
  }
  if (/Android/.test(ua) && /Firefox/.test(ua)) {
    return {
      title: "Install from the menu",
      steps: ["Open the browser menu (⋮).", "Choose Install."],
    };
  }
  if (/Android/.test(ua)) {
    return {
      title: "Install from the menu",
      steps: ["Open the browser menu (⋮).", "Choose Install app (or Add to Home screen)."],
    };
  }
  if (/Firefox/.test(ua)) {
    return {
      title: "Not supported in Firefox",
      steps: ["Firefox on desktop can't install web apps.", "Use Chrome, Edge or Safari instead."],
    };
  }
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) {
    return { title: "Add to Dock", steps: ["In the menu bar choose File.", "Choose Add to Dock."] };
  }
  return {
    title: "Install from the browser",
    steps: [
      "Click the install icon at the right end of the address bar.",
      "No icon? Open the browser menu and choose Install (in Chrome, under Cast, save and share).",
    ],
  };
}

export function currentInstallHelp(): InstallHelp {
  return installHelp({
    ua: navigator.userAgent,
    secure: window.isSecureContext,
    touchPoints: navigator.maxTouchPoints,
  });
}
