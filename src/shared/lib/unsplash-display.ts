import type { StoredUnsplashCoverPayload } from "../schemas/unsplash";

export type UnsplashDisplayPreset = "cover" | "card";

type PresetParams = Readonly<Record<string, string>>;

const PRESET_PARAMS: Record<UnsplashDisplayPreset, PresetParams> = {
  cover: { w: "1600", q: "80", auto: "format", fit: "max" },
  card: { w: "500", q: "75", auto: "format", fit: "max" },
};

const COVER_SRCSET_WIDTHS = [800, 1600, 2400] as const;

type SourceWithFallback = Pick<StoredUnsplashCoverPayload, "url" | "thumbUrl" | "rawUrl">;

export function buildUnsplashDisplayUrl(
  payload: SourceWithFallback,
  preset: UnsplashDisplayPreset
): string {
  const raw = payload.rawUrl;
  if (!raw) {
    return preset === "cover" ? payload.url : payload.thumbUrl;
  }

  const params = PRESET_PARAMS[preset];
  try {
    const u = new URL(raw);
    for (const [k, v] of Object.entries(params)) {
      u.searchParams.set(k, v);
    }
    return u.toString();
  } catch {
    return preset === "cover" ? payload.url : payload.thumbUrl;
  }
}

export function buildUnsplashDisplaySrcSet(payload: SourceWithFallback): string | null {
  const raw = payload.rawUrl;
  if (!raw) return null;
  try {
    new URL(raw);
  } catch {
    return null;
  }

  const base = buildUnsplashDisplayUrl(payload, "cover");
  return COVER_SRCSET_WIDTHS.map((w) => {
    const u = new URL(base);
    u.searchParams.set("w", String(w));
    return `${u.toString()} ${w}w`;
  }).join(", ");
}
