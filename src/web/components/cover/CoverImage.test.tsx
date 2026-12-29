import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";

const mockFeaturesValue = { current: { data: { unsplash: false } } };

vi.mock("@/web/hooks/use-features", () => ({
  useFeatures: () => mockFeaturesValue.current,
}));

vi.mock("@/web/hooks/use-unsplash-search", () => ({
  useUnsplashSearch: () => ({
    results: [],
    debouncedQuery: "",
    isCurated: true,
    isLoading: false,
    isError: false,
    error: null,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: vi.fn(),
    totalPages: 1,
    total: 0,
  }),
}));

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

const SAMPLE_ATTRIBUTION = {
  name: "Jane Doe",
  profileUrl: "https://unsplash.com/@janedoe?utm_source=cadence&utm_medium=referral",
  photoUrl: "https://unsplash.com/photos/abc?utm_source=cadence&utm_medium=referral",
};

const SAMPLE_PAYLOAD: UnsplashCoverPayload = {
  id: "abc",
  rawUrl: "https://images.unsplash.com/abc-raw.jpg",
  url: "https://images.unsplash.com/abc.jpg",
  thumbUrl: "https://images.unsplash.com/abc-thumb.jpg",
  blurHash: null,
  color: "#112233",
  description: "A sample",
  width: 3000,
  height: 2000,
  photoUrl: SAMPLE_ATTRIBUTION.photoUrl,
  downloadLocation: "https://api.unsplash.com/photos/abc/download",
  user: {
    name: SAMPLE_ATTRIBUTION.name,
    username: "janedoe",
    profileUrl: SAMPLE_ATTRIBUTION.profileUrl,
  },
};

import { CoverImage } from "./CoverImage";

interface RenderOpts {
  coverUrl?: string | null;
  attribution?: typeof SAMPLE_ATTRIBUTION | null;
  editable?: boolean;
  onUpload?: (file: File) => void;
  onRemove?: () => void;
  onApplyUnsplash?: (p: UnsplashCoverPayload) => void;
  onPositionChange?: (pos: number) => void;
}

function renderCover(opts: RenderOpts = {}) {
  const onUpload = opts.onUpload ?? vi.fn();
  const onRemove = opts.onRemove ?? vi.fn();
  const onApplyUnsplash = opts.onApplyUnsplash ?? vi.fn();

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  const utils = render(
    <CoverImage
      coverUrl={opts.coverUrl ?? null}
      coverAttribution={opts.attribution}
      onUpload={onUpload}
      onRemove={onRemove}
      onApplyUnsplash={onApplyUnsplash}
      editable={opts.editable ?? true}
      onPositionChange={opts.onPositionChange}
    />,
    { wrapper: Wrapper }
  );

  return { ...utils, onUpload, onRemove, onApplyUnsplash };
}

describe("CoverImage", () => {
  beforeEach(() => {
    mockFeaturesValue.current = { data: { unsplash: false } };
  });

  describe("picker wiring", () => {
    it("opens the picker when the empty placeholder is clicked", async () => {
      const user = userEvent.setup();
      renderCover({ coverUrl: null });

      expect(screen.queryByRole("dialog")).toBeNull();

      await user.click(screen.getByLabelText("Add cover image"));

      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByLabelText("Upload cover image")).toBeInTheDocument();
    });

    it("opens the picker when the 'Change cover' button is clicked", async () => {
      const user = userEvent.setup();
      renderCover({ coverUrl: "https://example.com/cover.jpg" });

      await user.click(screen.getByRole("button", { name: /change cover image/i }));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });

  describe("attribution overlay", () => {
    it("renders the 'Photo by {name} on Unsplash' chip when attribution is provided", () => {
      renderCover({
        coverUrl: SAMPLE_PAYLOAD.url,
        attribution: SAMPLE_ATTRIBUTION,
      });

      expect(screen.getByText(/photo by/i)).toBeInTheDocument();
      const nameLink = screen.getByRole("link", { name: SAMPLE_ATTRIBUTION.name });
      expect(nameLink).toHaveAttribute("href", SAMPLE_ATTRIBUTION.profileUrl);
      expect(nameLink).toHaveAttribute("target", "_blank");
      expect(nameLink).toHaveAttribute("rel", "noopener noreferrer");

      const unsplashLink = screen.getByRole("link", { name: "Unsplash" });
      expect(unsplashLink).toHaveAttribute("href", SAMPLE_ATTRIBUTION.photoUrl);
      expect(unsplashLink).toHaveAttribute("target", "_blank");
      expect(unsplashLink).toHaveAttribute("rel", "noopener noreferrer");
    });

    it("does not render the attribution chip when no attribution is provided", () => {
      renderCover({
        coverUrl: "https://example.com/cover.jpg",
        attribution: null,
      });
      expect(screen.queryByText(/photo by/i)).toBeNull();
    });

    it("hides the attribution chip while repositioning", async () => {
      const user = userEvent.setup();
      renderCover({
        coverUrl: SAMPLE_PAYLOAD.url,
        attribution: SAMPLE_ATTRIBUTION,
        onPositionChange: vi.fn(),
      });

      expect(screen.getByText(/photo by/i)).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /reposition cover image/i }));

      expect(screen.queryByText(/photo by/i)).toBeNull();
    });
  });

  it("ends repositioning on Escape, and marks the key as used for what is around the cover", async () => {
    const user = userEvent.setup();
    const onPositionChange = vi.fn();
    renderCover({ coverUrl: SAMPLE_PAYLOAD.url, onPositionChange });
    await user.click(screen.getByRole("button", { name: /reposition cover image/i }));

    const isUnused = fireEvent.keyDown(document.body, { key: "Escape" });
    expect(isUnused).toBe(false);
    expect(screen.queryByText("Drag image to reposition")).not.toBeInTheDocument();
    expect(onPositionChange).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
  });

  describe("remove confirmation", () => {
    it("does not call onRemove immediately — opens a confirm dialog", async () => {
      const user = userEvent.setup();
      const onRemove = vi.fn();
      renderCover({
        coverUrl: "https://example.com/cover.jpg",
        onRemove,
      });

      await user.click(screen.getByRole("button", { name: /remove cover image/i }));

      expect(onRemove).not.toHaveBeenCalled();
      expect(screen.getByRole("heading", { name: /remove cover image\?/i })).toBeInTheDocument();
    });

    it("confirms the remove and fires onRemove", async () => {
      const user = userEvent.setup();
      const onRemove = vi.fn();
      renderCover({
        coverUrl: "https://example.com/cover.jpg",
        onRemove,
      });

      await user.click(screen.getByRole("button", { name: /remove cover image/i }));
      await user.click(screen.getByRole("button", { name: "Remove" }));

      expect(onRemove).toHaveBeenCalledTimes(1);
    });

    it("cancels and does not fire onRemove", async () => {
      const user = userEvent.setup();
      const onRemove = vi.fn();
      renderCover({
        coverUrl: "https://example.com/cover.jpg",
        onRemove,
      });

      await user.click(screen.getByRole("button", { name: /remove cover image/i }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(onRemove).not.toHaveBeenCalled();
    });
  });

  describe("tap-to-open on mobile", () => {
    it("opens the picker when the cover container itself is clicked", async () => {
      const user = userEvent.setup();
      const { container } = renderCover({
        coverUrl: "https://example.com/cover.jpg",
      });

      const img = container.querySelector("img");
      if (!img) throw new Error("cover <img> not rendered");
      await user.click(img);

      expect(screen.getByRole("heading", { name: /set cover image/i })).toBeInTheDocument();
    });
  });
});
