import { useEffect, useState } from "react";

function isInputElement(target: EventTarget | null): boolean {
  if (!target) return false;
  const el = target as HTMLElement;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return false;
}

export function useHotkey(
  key: string,
  handler: () => void,
  options?: { ctrlOrMeta?: boolean; enabled?: boolean }
): void {
  useEffect(() => {
    const enabled = options?.enabled ?? true;
    if (!enabled) return;

    function onKeyDown(e: KeyboardEvent) {
      if (!e.key) return;
      if (options?.ctrlOrMeta && !(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() !== key.toLowerCase()) return;
      if (isInputElement(e.target)) return;

      e.preventDefault();
      handler();
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [key, handler, options?.ctrlOrMeta, options?.enabled]);
}

const chordListeners = new Set<(prefix: string | null) => void>();
let currentChordPrefix: string | null = null;

function setChordPrefix(prefix: string | null) {
  currentChordPrefix = prefix;
  for (const listener of chordListeners) {
    listener(prefix);
  }
}

export function useChordIndicator(): string | null {
  const [prefix, setPrefix] = useState<string | null>(() => currentChordPrefix);

  useEffect(() => {
    const listener = (p: string | null) => setPrefix(p);
    chordListeners.add(listener);
    return () => {
      chordListeners.delete(listener);
    };
  }, []);

  return prefix;
}

export function useHotkeyChord(
  firstKey: string,
  secondKey: string,
  handler: () => void,
  options?: { enabled?: boolean }
): void {
  useEffect(() => {
    const enabled = options?.enabled ?? true;
    if (!enabled) return;

    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    function onKeyDown(e: KeyboardEvent) {
      if (!e.key) return;
      if (isInputElement(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (currentChordPrefix === firstKey && e.key.toLowerCase() === secondKey.toLowerCase()) {
        e.preventDefault();
        if (timeoutId) clearTimeout(timeoutId);
        setChordPrefix(null);
        handler();
      } else if (!currentChordPrefix && e.key.toLowerCase() === firstKey.toLowerCase()) {
        setChordPrefix(firstKey);
        timeoutId = setTimeout(() => {
          setChordPrefix(null);
        }, 1000);
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [firstKey, secondKey, handler, options?.enabled]);
}
