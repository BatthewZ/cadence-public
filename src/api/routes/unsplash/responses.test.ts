/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect, vi } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import unsplashRoutes from "./unsplash.routes";

const PHOTO = {
  id: "abc123",
  width: 4000,
  height: 3000,
  color: null,
  blur_hash: null,
  description: null,
  alt_description: "A mountain",
  urls: {
    raw: "https://images.unsplash.com/raw",
    full: "https://images.unsplash.com/full",
    regular: "https://images.unsplash.com/regular",
    small: "https://images.unsplash.com/small",
    thumb: "https://images.unsplash.com/thumb",
  },
  links: {
    self: "https://api.unsplash.com/photos/abc123",
    html: "https://unsplash.com/photos/abc123",
    download: "https://unsplash.com/photos/abc123/download",
    download_location: "https://api.unsplash.com/photos/abc123/download?ixid=xxx",
  },
  user: { username: "janesmith", name: "Jane Smith" },
};

const SEARCH = "GET /unsplash/search";
const CURATED = "GET /unsplash/curated";

const send = {} as Record<"owner" | "hurried", ReturnType<typeof documentedApi>>;
const askUnsplash = vi.fn<typeof fetch>();
let dispose: () => Promise<void>;

beforeAll(async () => {
  const { d1, ...db } = await createTestD1();
  dispose = db.dispose;
  vi.stubGlobal("fetch", askUnsplash);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const env = { UNSPLASH_ACCESS_KEY: "key" };
  send.owner = documentedApi(unsplashRoutes, fakeAuth(d1, TEST_USER, { env }));
  send.hurried = documentedApi(unsplashRoutes, fakeAuth(d1, TEST_USER_2, { env }));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await dispose();
});

const whenUnsplashSends =
  (body: unknown, status = 200) =>
  () => {
    askUnsplash.mockResolvedValue(Response.json(body, { status }));
    return { query: "query=hills" };
  };
const whenUnreachable = () => {
  askUnsplash.mockRejectedValue(new TypeError("no route to host"));
  return { query: "query=hills" };
};
const oneResult = { page: 1, perPage: 24, results: [{ id: "abc123", description: "A mountain" }] };
const noUpstreamStatus = expect.not.objectContaining({
  upstreamStatus: expect.anything() as unknown,
}) as object;

describe("Unsplash replies are as declared", () => {
  itRepliesAsDeclared<"owner" | "hurried">({
    routes: unsplashRoutes,
    send,
    cases: [
      [
        `${SEARCH} 200`,
        "with photos",
        whenUnsplashSends({ total: 1, total_pages: 1, results: [PHOTO] }),
        oneResult,
      ],
      [`${CURATED} 200`, "with photos", whenUnsplashSends([PHOTO]), oneResult],
      [
        `${CURATED} 400`,
        "for page 51",
        () => ({ query: "page=51" }),
        { error: "Validation failed", details: [{ path: "page" }] },
      ],
      [
        `${CURATED} 429`,
        "when Unsplash's own limit is used up",
        whenUnsplashSends({}, 429),
        { upstreamStatus: 429 },
      ],
      [
        `${CURATED} 502`,
        "when Unsplash fails",
        whenUnsplashSends({}, 403),
        { upstreamStatus: 403 },
      ],
      [`${SEARCH} 502`, "when Unsplash can't be reached", whenUnreachable, noUpstreamStatus],
      [`${CURATED} 502`, "when Unsplash can't be reached", whenUnreachable, noUpstreamStatus],
    ],
    limits: { as: "hurried", shared: [[[`${SEARCH} 429`, `${CURATED} 429`], 30]] },
  });
});
