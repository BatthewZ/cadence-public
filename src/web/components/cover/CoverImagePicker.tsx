import { ExternalLink, ImagePlus, Loader2, RefreshCw, UploadCloud, X } from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { buildUnsplashDisplayUrl } from "@/shared/lib/unsplash-display";
import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "@/shared/schemas/upload";
import { SearchInput } from "@/web/components/form/SearchInput";
import { Select } from "@/web/components/form/Select";
import { Alert } from "@/web/components/ui/Alert";
import { Button } from "@/web/components/ui/Button";
import { Dialog } from "@/web/components/ui/Dialog";
import { Skeleton } from "@/web/components/ui/Skeleton";
import { Tabs } from "@/web/components/ui/Tabs";
import { useFeatures } from "@/web/hooks/use-features";
import { useFileUpload } from "@/web/hooks/use-file-upload";
import { type UnsplashOrientation, useUnsplashSearch } from "@/web/hooks/use-unsplash-search";
import { formatBytes } from "@/web/util/format";
import { COVER_PRESET, isAnimatedGif, optimizeImage } from "@/web/util/image-optimization";
import { cn } from "@/web/util/style/style";

type CoverTabValue = "upload" | "unsplash";

interface CoverImagePickerProps {
  open: boolean;
  onClose: () => void;
  onUploadFile: (file: File) => void;
  onSelectUnsplash: (payload: UnsplashCoverPayload) => void;
  initialTab?: CoverTabValue;
}

const ACCEPT_STRING = ALLOWED_IMAGE_TYPES.join(",");

const ORIENTATION_LABELS: Record<"any" | UnsplashOrientation, string> = {
  any: "Any orientation",
  landscape: "Landscape",
  portrait: "Portrait",
  squarish: "Square",
};

export function CoverImagePicker({
  open,
  onClose,
  onUploadFile,
  onSelectUnsplash,
  initialTab,
}: CoverImagePickerProps) {
  const features = useFeatures();
  const unsplashEnabled = features.data?.unsplash === true;

  const resolvedInitial: CoverTabValue = initialTab ?? (unsplashEnabled ? "unsplash" : "upload");

  const [activeTab, setActiveTab] = useState<CoverTabValue>(resolvedInitial);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setActiveTab(resolvedInitial);
    }
  }
  if (!unsplashEnabled && activeTab === "unsplash") {
    setActiveTab("upload");
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      className={cn("max-w-[64rem] h-[min(80vh,40rem)] p-0")}
      aria-labelledby="cover-image-picker-title"
    >
      <div className="h-full flex flex-col">
        <div className="flex items-center justify-between gap-r4 px-r3 py-r4 border-b border-border-default shrink-0">
          <h2 id="cover-image-picker-title" className="text-body-1 font-semibold text-fg-primary">
            Set cover image
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className={cn(
              "inline-flex items-center justify-center rounded-md p-r6 duration-fast cursor-pointer",
              "text-fg-secondary hover:bg-surface-2 active:bg-surface-3",
              "ring-2 ring-transparent focus-visible:ring-border-focus focus-visible:ring-offset-0"
            )}
          >
            <X size={18} />
          </button>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as CoverTabValue)}
          defaultValue={resolvedInitial}
          variant="underline"
          className="flex-1 min-h-0 flex flex-col"
        >
          {unsplashEnabled ? (
            <div className="px-r3 pt-r5 shrink-0">
              <Tabs.List>
                <Tabs.Tab value="upload">Upload</Tabs.Tab>
                <Tabs.Tab value="unsplash">Unsplash</Tabs.Tab>
              </Tabs.List>
            </div>
          ) : null}

          <Tabs.Panel value="upload" className="flex-1 min-h-0 overflow-hidden px-r3 py-r4">
            <UploadPanel
              onUploaded={(file) => {
                onUploadFile(file);
                onClose();
              }}
            />
          </Tabs.Panel>

          {unsplashEnabled ? (
            <Tabs.Panel value="unsplash" className="flex-1 min-h-0 overflow-hidden flex flex-col">
              <UnsplashPanel
                active={open && activeTab === "unsplash"}
                onSelect={(payload) => {
                  onSelectUnsplash(payload);
                  onClose();
                }}
              />
            </Tabs.Panel>
          ) : null}
        </Tabs>
      </div>
    </Dialog>
  );
}

interface UploadPanelProps {
  onUploaded: (file: File) => void;
}

function UploadPanel({ onUploaded }: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { validate } = useFileUpload();
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleFile = useCallback(
    async (file: File) => {
      const validationError = validate(file, {
        accept: ALLOWED_IMAGE_TYPES,
        maxSize: MAX_UPLOAD_SIZE,
      });
      if (validationError) {
        setError(validationError.message);
        return;
      }
      setError(null);
      setBusy(true);
      try {
        const animated = await isAnimatedGif(file).catch(() => false);
        const toUpload = animated
          ? file
          : await optimizeImage(file, COVER_PRESET).catch(() => file);
        onUploaded(toUpload);
      } finally {
        setBusy(false);
      }
    },
    [validate, onUploaded]
  );

  const handleInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) void handleFile(file);
    },
    [handleFile]
  );

  const openFilePicker = useCallback(() => {
    if (busy) return;
    inputRef.current?.click();
  }, [busy]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFilePicker();
      }
    },
    [openFilePicker]
  );

  const handleDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      if (busy) return;
      const file = e.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [busy, handleFile]
  );

  return (
    <div className="h-full flex flex-col gap-r4">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload cover image"
        aria-disabled={busy || undefined}
        onClick={openFilePicker}
        onKeyDown={handleKeyDown}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        data-drag-over={dragOver || undefined}
        data-busy={busy || undefined}
        className={cn(
          "flex-1 flex flex-col items-center justify-center gap-r5 min-h-0",
          "rounded-lg border-2 border-dashed border-border-strong",
          "bg-surface-1 text-fg-secondary cursor-pointer duration-fast",
          "hover:bg-surface-2 hover:border-fg-muted",
          "data-[drag-over]:bg-accent-subtle data-[drag-over]:border-accent data-[drag-over]:text-accent",
          "data-[busy]:opacity-60 data-[busy]:cursor-progress",
          "ring-2 ring-transparent focus-visible:ring-border-focus focus-visible:ring-offset-2 focus:outline-none"
        )}
      >
        {busy ? (
          <Loader2 size={36} className="animate-spin" aria-hidden="true" />
        ) : (
          <UploadCloud size={36} aria-hidden="true" />
        )}
        <div className="text-center">
          <p className="text-body-1 font-semibold text-fg-primary">
            {busy ? "Preparing image..." : "Drop an image or click to browse"}
          </p>
          <p className="text-body-3 text-fg-muted mt-r6">
            JPEG, PNG, GIF, or WebP. Up to {formatBytes(MAX_UPLOAD_SIZE)}.
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_STRING}
          onChange={handleInputChange}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>

      <div aria-live="polite" className="min-h-[1.5rem]">
        {error ? (
          <Alert variant="error" role="alert">
            {error}
          </Alert>
        ) : null}
      </div>
    </div>
  );
}

interface UnsplashPanelProps {
  active: boolean;
  onSelect: (payload: UnsplashCoverPayload) => void;
}

type OrientationValue = "any" | UnsplashOrientation;

function UnsplashPanel({ active, onSelect }: UnsplashPanelProps) {
  const [query, setQuery] = useState("");
  const [orientation, setOrientation] = useState<OrientationValue>("landscape");

  const search = useUnsplashSearch({
    query,
    orientation: orientation === "any" ? undefined : orientation,
    enabled: active,
  });

  const {
    results,
    isLoading,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    refetch,
    isCurated,
    debouncedQuery,
  } = search;

  const sentinelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root) return;
    if (!active) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) {
            fetchNextPage();
          }
        }
      },
      { root, rootMargin: "200px" }
    );

    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [active, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const showEmpty = !isLoading && !isError && results.length === 0 && debouncedQuery.length > 0;
  const showCuratedEmpty = !isLoading && !isError && results.length === 0 && isCurated;

  return (
    <>
      <div
        className={cn(
          "sticky top-0 z-10 flex flex-col gap-r5 px-r3 py-r4",
          "border-b border-border-default bg-surface-0 shrink-0",
          "sm:flex-row sm:items-center"
        )}
      >
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search Unsplash (e.g. mountains, focus, workspace)"
          className="flex-1"
        />
        <Select
          value={orientation}
          onChange={(e) => setOrientation(e.target.value as OrientationValue)}
          aria-label="Orientation filter"
          className="sm:w-[14rem]"
        >
          {(["landscape", "portrait", "squarish", "any"] as const).map((v) => (
            <option key={v} value={v}>
              {ORIENTATION_LABELS[v]}
            </option>
          ))}
        </Select>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-r3 py-r4"
        aria-live="polite"
      >
        {isError ? (
          <Alert variant="error" className="flex-col items-start gap-r5">
            <div>{error?.message ?? "Unsplash is unavailable right now. Please try again."}</div>
            <Button type="button" variant="secondary" size="sm" onClick={() => refetch()}>
              <RefreshCw size={14} className="mr-r6" aria-hidden="true" />
              Retry
            </Button>
          </Alert>
        ) : isLoading ? (
          <PhotoGridSkeleton />
        ) : showEmpty ? (
          <div className="flex flex-col items-center justify-center gap-r5 py-r1 text-center">
            <ImagePlus size={32} className="text-fg-muted" aria-hidden="true" />
            <p className="text-body-2 text-fg-secondary">No photos match that search.</p>
            <p className="text-body-3 text-fg-muted">
              Try a broader term, or clear the search to see curated picks.
            </p>
          </div>
        ) : showCuratedEmpty ? (
          <div className="flex flex-col items-center justify-center gap-r5 py-r1 text-center">
            <ImagePlus size={32} className="text-fg-muted" aria-hidden="true" />
            <p className="text-body-2 text-fg-secondary">No curated photos available right now.</p>
          </div>
        ) : (
          <>
            <PhotoGrid photos={results} onSelect={onSelect} />
            <div
              ref={sentinelRef}
              aria-hidden="true"
              data-testid="unsplash-picker-sentinel"
              className="h-r1 w-full"
            />
            {isFetchingNextPage ? (
              <div className="flex items-center justify-center py-r3 text-body-3 text-fg-muted">
                <Loader2 size={16} className="animate-spin mr-r6" aria-hidden="true" />
                Loading more photos...
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="px-r3 py-r5 border-t border-border-default bg-surface-1 text-body-3 text-fg-muted shrink-0">
        Photos provided by{" "}
        <a
          href="https://unsplash.com/?utm_source=cadence&utm_medium=referral"
          target="_blank"
          rel="noopener noreferrer"
          className="text-accent hover:underline"
        >
          Unsplash
        </a>
        .
      </div>
    </>
  );
}

interface PhotoGridProps {
  photos: UnsplashCoverPayload[];
  onSelect: (payload: UnsplashCoverPayload) => void;
}

function PhotoGrid({ photos, onSelect }: PhotoGridProps) {
  return (
    <ul
      role="listbox"
      aria-label="Unsplash photos"
      className="grid gap-r4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
    >
      {photos.map((photo) => (
        <li key={photo.id} className="list-none">
          <PhotoCard photo={photo} onSelect={onSelect} />
        </li>
      ))}
    </ul>
  );
}

interface PhotoCardProps {
  photo: UnsplashCoverPayload;
  onSelect: (payload: UnsplashCoverPayload) => void;
}

function PhotoCard({ photo, onSelect }: PhotoCardProps) {
  const description = photo.description ?? `Photo by ${photo.user.name}`;

  return (
    <div
      className={cn(
        "group relative rounded-lg overflow-hidden",
        "bg-surface-2 border border-border-default",
        "ring-2 ring-transparent duration-fast",
        "focus-within:ring-border-focus focus-within:ring-offset-2",
        "hover:border-fg-muted"
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(photo)}
        aria-label={`Use photo by ${photo.user.name}`}
        className={cn("block w-full cursor-pointer text-left", "focus:outline-none")}
        style={{ aspectRatio: "3 / 2" }}
      >
        <img
          src={buildUnsplashDisplayUrl(photo, "card")}
          alt={description}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="w-full h-full object-cover duration-fast group-hover:scale-[1.02]"
          style={{ backgroundColor: photo.color ?? undefined }}
        />
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-0 bg-gradient-to-t from-black/60 via-black/0 to-black/0",
            "opacity-80 group-hover:opacity-100 duration-fast"
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-x-0 top-0 flex justify-end p-r5",
            "opacity-0 group-hover:opacity-100 duration-fast"
          )}
        >
          <span className="inline-flex items-center gap-r6 rounded-md bg-black/60 px-r5 py-r6 text-body-3 font-medium text-white">
            Use this photo
          </span>
        </span>
      </button>

      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex items-center justify-between gap-r5",
          "px-r4 py-r5 text-body-3"
        )}
      >
        <a
          href={photo.user.profileUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "inline-flex items-center gap-r6 max-w-full truncate",
            "text-white/90 hover:text-white hover:underline",
            "pointer-events-auto"
          )}
        >
          <span className="truncate font-medium">{photo.user.name}</span>
        </a>
        <a
          href={photo.photoUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          aria-label={`View photo by ${photo.user.name} on Unsplash`}
          className={cn(
            "inline-flex items-center gap-r6 text-white/80 hover:text-white",
            "pointer-events-auto"
          )}
        >
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

const SKELETON_KEYS = Array.from({ length: 9 }, (_, i) => `sk-${i}`);

function PhotoGridSkeleton() {
  return (
    <div
      className="grid gap-r4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
      aria-label="Loading photos"
    >
      {SKELETON_KEYS.map((key) => (
        <Skeleton
          key={key}
          variant="rounded"
          className="w-full"
          style={{ aspectRatio: "3 / 2", height: "auto" }}
        />
      ))}
    </div>
  );
}
