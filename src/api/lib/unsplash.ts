import {
  MAX_PHOTO_DESCRIPTION,
  UNSPLASH_DEFAULT_APP_NAME,
  UNSPLASH_UTM_MEDIUM,
  type UnsplashCoverPayload,
  type UnsplashCuratedInput,
  type UnsplashSearchInput,
  type UnsplashSearchResponse,
} from "../../shared/schemas/unsplash";
import type { AppBindings } from "../env";
import { logError } from "./log-path";

const UNSPLASH_API_BASE = "https://api.unsplash.com";
const REQUEST_TIMEOUT_MS = 8_000;
const CURATED_DEFAULT_TOTAL_PAGES = 50;

export type RawUnsplashPhoto = {
  id: string;
  width: number;
  height: number;
  color: string | null;
  blur_hash: string | null;
  description: string | null;
  alt_description?: string | null;
  urls: {
    raw: string;
    full: string;
    regular: string;
    small: string;
    thumb: string;
  };
  links: {
    self: string;
    html: string;
    download: string;
    download_location: string;
  };
  user: {
    username: string;
    name: string;
    profile_image?: {
      small?: string;
      medium?: string;
      large?: string;
    };
  };
};

type RawUnsplashSearchResponse = {
  total: number;
  total_pages: number;
  results: RawUnsplashPhoto[];
};

export type UnsplashService = {
  searchPhotos(input: UnsplashSearchInput): Promise<UnsplashSearchResponse>;
  listCurated(input: UnsplashCuratedInput): Promise<UnsplashSearchResponse>;
  // Unsplash's API terms require this request whenever someone applies a photo.
  trackDownload(downloadLocation: string): Promise<void>;
};

export class UnsplashError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "UnsplashError";
    this.status = status;
  }
}

export function appendUtm(url: string, appName: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", appName);
    u.searchParams.set("utm_medium", UNSPLASH_UTM_MEDIUM);
    return u.toString();
  } catch {
    const separator = url.includes("?") ? "&" : "?";
    const utm = `utm_source=${encodeURIComponent(appName)}&utm_medium=${encodeURIComponent(
      UNSPLASH_UTM_MEDIUM
    )}`;
    return `${url}${separator}${utm}`;
  }
}

function shortened(description: string | null): string | null {
  if (description === null || description.length <= MAX_PHOTO_DESCRIPTION) return description;
  const cut = description.slice(0, MAX_PHOTO_DESCRIPTION - 1);
  return `${cut.replace(/[\uD800-\uDBFF]$/, "")}…`;
}

export function toCoverPayload(photo: RawUnsplashPhoto, appName: string): UnsplashCoverPayload {
  const profileBase = `https://unsplash.com/@${photo.user.username}`;
  return {
    id: photo.id,
    rawUrl: photo.urls.raw,
    url: photo.urls.regular,
    thumbUrl: photo.urls.thumb,
    blurHash: photo.blur_hash ?? null,
    color: photo.color ?? null,
    description: shortened(photo.description ?? photo.alt_description ?? null),
    width: photo.width,
    height: photo.height,
    photoUrl: appendUtm(photo.links.html, appName),
    downloadLocation: photo.links.download_location,
    user: {
      name: photo.user.name,
      username: photo.user.username,
      profileUrl: appendUtm(profileBase, appName),
    },
  };
}

async function unsplashFetch(url: string, accessKey: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Client-ID ${accessKey}`,
        "Accept-Version": "v1",
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function buildSearchUrl(input: UnsplashSearchInput): string {
  const params = new URLSearchParams();
  params.set("query", input.query);
  params.set("page", String(input.page));
  params.set("per_page", String(input.perPage));
  if (input.orientation) {
    params.set("orientation", input.orientation);
  }
  return `${UNSPLASH_API_BASE}/search/photos?${params.toString()}`;
}

function buildCuratedUrl(input: UnsplashCuratedInput): string {
  const params = new URLSearchParams();
  params.set("page", String(input.page));
  params.set("per_page", String(input.perPage));
  params.set("order_by", "latest");
  return `${UNSPLASH_API_BASE}/photos?${params.toString()}`;
}

async function readError(res: Response, context: string): Promise<never> {
  const body = await res.text().catch(() => "");
  logError(`[Unsplash] ${context} failed`, {
    status: res.status,
    upstreamBody: body.slice(0, 500) || undefined,
  });
  throw new UnsplashError(`Unsplash request failed (${context})`, res.status);
}

export function createUnsplashService(env: AppBindings): UnsplashService | null {
  const accessKey = env.UNSPLASH_ACCESS_KEY;
  if (!accessKey || accessKey.trim() === "") {
    return null;
  }
  const appName = env.UNSPLASH_APP_NAME?.trim() || UNSPLASH_DEFAULT_APP_NAME;

  return {
    async searchPhotos(input) {
      const url = buildSearchUrl(input);
      const res = await unsplashFetch(url, accessKey);
      if (!res.ok) {
        await readError(res, "searchPhotos");
      }
      const raw: RawUnsplashSearchResponse = await res.json();
      return {
        page: input.page,
        perPage: input.perPage,
        total: raw.total ?? 0,
        totalPages: raw.total_pages ?? 0,
        results: (raw.results ?? []).map((p) => toCoverPayload(p, appName)),
      };
    },

    async listCurated(input) {
      const url = buildCuratedUrl(input);
      const res = await unsplashFetch(url, accessKey);
      if (!res.ok) {
        await readError(res, "listCurated");
      }
      const raw: RawUnsplashPhoto[] = await res.json();
      const results = raw.map((p) => toCoverPayload(p, appName));
      const totalPages = CURATED_DEFAULT_TOTAL_PAGES;
      return {
        page: input.page,
        perPage: input.perPage,
        total: totalPages * input.perPage,
        totalPages,
        results,
      };
    },

    async trackDownload(downloadLocation) {
      try {
        const res = await unsplashFetch(downloadLocation, accessKey);
        if (!res.ok) {
          logError("[Unsplash] trackDownload non-OK", {
            status: res.status,
            url: downloadLocation,
          });
        }
      } catch (error) {
        logError("[Unsplash] trackDownload error", { url: downloadLocation }, error);
      }
    },
  };
}
