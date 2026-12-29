import { describe, expect, it } from "vitest";

import type { StoredUnsplashCoverPayload } from "@/shared/schemas/unsplash";

import { resolveCoverDisplay } from "./use-project-cover";

const photo: StoredUnsplashCoverPayload = {
  id: "photo-1",
  rawUrl: "https://images.unsplash.com/raw.jpg",
  url: "https://images.unsplash.com/full.jpg",
  thumbUrl: "https://images.unsplash.com/thumb.jpg",
  blurHash: null,
  color: "#112233",
  description: "A photograph",
  width: 1920,
  height: 1080,
  photoUrl: "https://unsplash.com/photos/photo-1",
  downloadLocation: "https://api.unsplash.com/photos/photo-1/download",
  user: { name: "Jane Doe", username: "janedoe", profileUrl: "https://unsplash.com/@janedoe" },
};

describe("what a cover shows", () => {
  it("is a cover-sized Unsplash photo with its credit", () => {
    const { coverUrl, coverAttribution } = resolveCoverDisplay(null, photo);
    const { origin, pathname, searchParams } = new URL(coverUrl!);
    expect(origin + pathname).toBe("https://images.unsplash.com/raw.jpg");
    expect(searchParams.get("w")).toBe("1600");
    expect(searchParams.get("auto")).toBe("format");
    expect(coverAttribution).toEqual({ ...photo.user, photoUrl: photo.photoUrl });
  });

  it.each([
    ["an uploaded picture", "abc/def.png", "/api/uploads/abc/def.png"],
    ["nothing for the preview of a page closed mid-upload", "blob:from-a-closed-page", null],
    ["nothing with no cover", undefined, null],
  ])("is %s", (_, key, coverUrl) => {
    expect(resolveCoverDisplay(key, null)).toEqual({
      coverUrl,
      coverSrcSet: null,
      coverAttribution: null,
      coverUploading: false,
    });
  });
});
