const VALIDATION_ORIGIN = "https://redirect.invalid";

function hasControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function safeRedirectPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw) return fallback;
  if (!raw.startsWith("/")) return fallback;
  if (raw.startsWith("//")) return fallback;
  if (raw.includes("\\")) return fallback;
  if (hasControlOrSpace(raw)) return fallback;

  let resolved: URL;
  try {
    resolved = new URL(raw, VALIDATION_ORIGIN);
  } catch {
    return fallback;
  }
  if (resolved.origin !== VALIDATION_ORIGIN) return fallback;

  return raw;
}
