import { GripVertical, ImagePlus, Pencil, Trash2 } from "lucide-react";
import {
  type ComponentPropsWithRef,
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "@/shared/schemas/upload";
import { CoverImagePicker } from "@/web/components/cover/CoverImagePicker";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { formatBytes } from "@/web/util/format";
import { cn } from "@/web/util/style/style";

export interface CoverImageAttribution {
  name: string;
  profileUrl: string;
  photoUrl: string;
}

type CoverImageProps = {
  coverUrl: string | null;
  coverSrcSet?: string | null;
  onUpload: (file: File) => void;
  onRemove: () => void;
  onApplyUnsplash?: (payload: UnsplashCoverPayload) => void;
  coverAttribution?: CoverImageAttribution | null;
  uploading?: boolean;
  editable?: boolean;
  position?: number | null;
  onPositionChange?: (position: number) => void;
  roundedTop?: boolean;
} & Omit<ComponentPropsWithRef<"div">, "children">;

function validateFile(file: File): string | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return `File type "${file.type || "unknown"}" is not allowed. Accepted types: ${ALLOWED_IMAGE_TYPES.join(", ")}.`;
  }
  if (file.size > MAX_UPLOAD_SIZE) {
    return `File is too large (${formatBytes(file.size)}). Maximum size is ${formatBytes(MAX_UPLOAD_SIZE)}.`;
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const COVER_ACTION_CHIP_CLASS =
  "flex items-center gap-r5 rounded-md bg-surface-1/90 px-r5 py-r6 text-body-3 font-medium opacity-0 pointer-events-none shadow-sm transition-opacity duration-fast hover:bg-surface-1 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto";

export const CoverImage = forwardRef<HTMLDivElement, CoverImageProps>(function CoverImage(
  {
    coverUrl,
    coverSrcSet,
    onUpload,
    onRemove,
    onApplyUnsplash,
    coverAttribution,
    uploading = false,
    editable = false,
    position: positionProp,
    onPositionChange,
    roundedTop = true,
    className,
    ...props
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [safetyError, setSafetyError] = useState<string | null>(null);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);

  const [repositioning, setRepositioning] = useState(false);
  const [dragPosition, setDragPosition] = useState<number>(positionProp ?? 50);
  const dragStartRef = useRef<{ y: number; startPosition: number } | null>(null);
  const isDraggingRef = useRef(false);

  const effectivePosition = repositioning ? dragPosition : (positionProp ?? 50);

  const openPicker = useCallback(() => {
    setSafetyError(null);
    setPickerOpen(true);
  }, []);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
  }, []);

  const handlePickerUpload = useCallback(
    (file: File) => {
      const error = validateFile(file);
      if (error) {
        setSafetyError(error);
        return;
      }
      setSafetyError(null);
      onUpload(file);
      setPickerOpen(false);
    },
    [onUpload]
  );

  const handlePickerUnsplash = useCallback(
    (payload: UnsplashCoverPayload) => {
      setSafetyError(null);
      onApplyUnsplash?.(payload);
      setPickerOpen(false);
    },
    [onApplyUnsplash]
  );

  const requestRemove = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setRemoveConfirmOpen(true);
  }, []);

  const confirmRemove = useCallback(() => {
    setSafetyError(null);
    setRemoveConfirmOpen(false);
    onRemove();
  }, [onRemove]);

  const cancelRemove = useCallback(() => {
    setRemoveConfirmOpen(false);
  }, []);

  const enterReposition = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setRepositioning(true);
      setDragPosition(positionProp ?? 50);
    },
    [positionProp]
  );

  const saveReposition = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setRepositioning(false);
      onPositionChange?.(Math.round(dragPosition));
    },
    [dragPosition, onPositionChange]
  );

  const cancelReposition = useCallback(() => {
    setRepositioning(false);
    setDragPosition(positionProp ?? 50);
  }, [positionProp]);

  const computePositionFromDelta = useCallback((deltaY: number) => {
    const container = containerRef.current;
    if (!container || !dragStartRef.current) return;

    const containerHeight = container.getBoundingClientRect().height;
    const percentDelta = (deltaY / containerHeight) * -100;
    const newPosition = clamp(dragStartRef.current.startPosition + percentDelta, 0, 100);
    setDragPosition(newPosition);
  }, []);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!repositioning) return;
      e.preventDefault();
      e.stopPropagation();
      isDraggingRef.current = true;
      dragStartRef.current = { y: e.clientY, startPosition: dragPosition };
    },
    [repositioning, dragPosition]
  );

  useEffect(() => {
    if (!repositioning) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current || !dragStartRef.current) return;
      e.preventDefault();
      const deltaY = e.clientY - dragStartRef.current.y;
      computePositionFromDelta(deltaY);
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
      dragStartRef.current = null;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelReposition();
      }
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [repositioning, computePositionFromDelta, cancelReposition]);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!repositioning) return;
      e.stopPropagation();
      const touch = e.touches[0];
      isDraggingRef.current = true;
      dragStartRef.current = { y: touch.clientY, startPosition: dragPosition };
    },
    [repositioning, dragPosition]
  );

  useEffect(() => {
    if (!repositioning) return;

    const handleTouchMove = (e: TouchEvent) => {
      if (!isDraggingRef.current || !dragStartRef.current) return;
      e.preventDefault();
      const touch = e.touches[0];
      const deltaY = touch.clientY - dragStartRef.current.y;
      computePositionFromDelta(deltaY);
    };

    const handleTouchEnd = () => {
      isDraggingRef.current = false;
      dragStartRef.current = null;
    };

    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    document.addEventListener("touchend", handleTouchEnd);

    return () => {
      document.removeEventListener("touchmove", handleTouchMove);
      document.removeEventListener("touchend", handleTouchEnd);
    };
  }, [repositioning, computePositionFromDelta]);

  const displayUrl = coverUrl;
  const showAttribution = !!coverAttribution && !!displayUrl && !repositioning && !uploading;

  return (
    <div ref={ref} className={cn("relative isolate", className)} {...props}>
      <div
        ref={containerRef}
        className={cn(
          "relative overflow-hidden",
          displayUrl ? "h-32 md:h-40" : "h-12 sm:h-24 md:h-32",
          roundedTop && "rounded-t-lg",
          !displayUrl && "bg-linear-to-br from-surface-1 to-surface-2",
          !displayUrl &&
            editable &&
            !repositioning &&
            "border border-dashed border-transparent hover:border-accent/40 hover:bg-accent-subtle/30 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2",
          !repositioning && "group",
          editable && !repositioning && "cursor-pointer",
          repositioning && "cursor-grab active:cursor-grabbing"
        )}
        onClick={editable && !repositioning && !uploading ? openPicker : undefined}
        role={editable && !displayUrl && !repositioning ? "button" : undefined}
        tabIndex={editable && !displayUrl && !repositioning ? 0 : undefined}
        aria-label={
          repositioning
            ? "Drag to reposition cover image"
            : editable && !displayUrl
              ? "Add cover image"
              : undefined
        }
        onKeyDown={
          editable && !displayUrl && !repositioning && !uploading
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openPicker();
                }
              }
            : undefined
        }
        onMouseDown={repositioning ? handleMouseDown : undefined}
        onTouchStart={repositioning ? handleTouchStart : undefined}
      >
        {displayUrl && (
          <img
            src={displayUrl}
            srcSet={coverSrcSet ?? undefined}
            sizes={coverSrcSet ? "100vw" : undefined}
            alt="Cover"
            className="h-full w-full object-cover select-none"
            style={{ objectPosition: `center ${effectivePosition}%` }}
            draggable={false}
          />
        )}

        {displayUrl && !repositioning && (
          <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-surface-1 to-transparent pointer-events-none" />
        )}

        {uploading && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
            <div className="size-6 animate-spin rounded-full border-2 border-white border-t-transparent" />
          </div>
        )}

        {repositioning && displayUrl && (
          <div className="absolute inset-0 flex flex-col items-center justify-between bg-black/30 py-r5">
            <p className="rounded-md bg-black/60 px-r4 py-r6 text-body-3 font-medium text-white select-none">
              Drag image to reposition
            </p>
            <div className="flex gap-r5">
              <button
                type="button"
                onClick={saveReposition}
                className="flex items-center gap-r6 rounded-md bg-surface-1/90 px-r5 py-r6 text-body-3 font-medium text-fg-primary shadow-sm hover:bg-surface-1"
                aria-label="Save cover position"
              >
                Save position
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cancelReposition();
                }}
                className="flex items-center gap-r6 rounded-md bg-surface-1/90 px-r5 py-r6 text-body-3 font-medium text-fg-secondary shadow-sm hover:bg-surface-1"
                aria-label="Cancel repositioning"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {editable && !uploading && !repositioning && (
          <>
            {!displayUrl && (
              <div className="absolute inset-0 flex items-center justify-center opacity-40 transition-all duration-fast group-hover:opacity-100">
                <div className="flex items-center gap-r5 text-body-2 text-fg-secondary transition-colors duration-fast group-hover:text-fg-primary">
                  <ImagePlus size={20} />
                  <span>Add cover</span>
                </div>
              </div>
            )}

            {displayUrl && (
              <div className="absolute inset-0 flex items-center justify-center gap-r5 bg-black/0 transition-all duration-fast group-hover:bg-black/40 group-focus-within:bg-black/40 z-10">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openPicker();
                  }}
                  className={cn(COVER_ACTION_CHIP_CLASS, "text-fg-primary")}
                  aria-label="Change cover image"
                >
                  <Pencil size={14} />
                  Change cover
                </button>
                {onPositionChange && (
                  <button
                    type="button"
                    onClick={enterReposition}
                    className={cn(COVER_ACTION_CHIP_CLASS, "text-fg-primary")}
                    aria-label="Reposition cover image"
                  >
                    <GripVertical size={14} />
                    Reposition
                  </button>
                )}
                <button
                  type="button"
                  onClick={requestRemove}
                  className={cn(COVER_ACTION_CHIP_CLASS, "text-status-error")}
                  aria-label="Remove cover image"
                >
                  <Trash2 size={14} />
                  Remove
                </button>
              </div>
            )}
          </>
        )}

        {showAttribution && (
          <div
            className={cn(
              "absolute top-0 right-0 z-20 max-w-[80%] p-r6",
              "pointer-events-none",
              "opacity-0 transition-opacity duration-fast",
              "group-hover:opacity-100 group-focus-within:opacity-100"
            )}
          >
            <div
              className={cn(
                "inline-flex items-center rounded bg-black/50 px-r6 py-[2px]",
                "text-xs leading-tight text-white/90 backdrop-blur-sm pointer-events-auto",
                "max-w-full truncate"
              )}
            >
              <span className="truncate">
                Photo by{" "}
                <a
                  href={coverAttribution.profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline-offset-2 hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {coverAttribution.name}
                </a>
                {" on "}
                <a
                  href={coverAttribution.photoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline-offset-2 hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  Unsplash
                </a>
              </span>
            </div>
          </div>
        )}
      </div>

      {safetyError && <p className="mt-r6 text-body-3 text-status-error">{safetyError}</p>}

      {editable && (
        <CoverImagePicker
          open={pickerOpen}
          onClose={closePicker}
          onUploadFile={handlePickerUpload}
          onSelectUnsplash={handlePickerUnsplash}
        />
      )}

      {editable && (
        <ConfirmDialog
          open={removeConfirmOpen}
          onClose={cancelRemove}
          onConfirm={confirmRemove}
          title="Remove cover image?"
          confirmLabel="Remove"
          confirmingLabel="Removing..."
        >
          This will clear the cover. You can always set a new one later.
        </ConfirmDialog>
      )}
    </div>
  );
});
