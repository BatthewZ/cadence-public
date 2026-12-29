import { X } from "lucide-react";
import { useRef } from "react";

import { Dialog } from "@/web/components/ui/Dialog";
import type { Attachment } from "@/web/hooks/use-task-attachments";

import { useReturnFocus } from "./use-return-focus";

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onNavigate,
}: {
  images: Attachment[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useReturnFocus(dialogRef);
  const current = images[currentIndex];
  if (!current) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft" && currentIndex > 0) onNavigate(currentIndex - 1);
    if (e.key === "ArrowRight" && currentIndex < images.length - 1) onNavigate(currentIndex + 1);
  };

  return (
    <Dialog
      ref={dialogRef}
      open
      onClose={onClose}
      onKeyDown={handleKeyDown}
      aria-label="Image preview"
      className="m-0 h-dvh max-h-none w-screen max-w-none rounded-none bg-black/80 p-0 shadow-none backdrop-blur-sm"
    >
      <div className="flex size-full items-center justify-center" onClick={onClose}>
        <button
          type="button"
          className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
          onClick={onClose}
          aria-label="Close preview"
        >
          <X size={20} />
        </button>

        <img
          src={current.url}
          alt={current.filename}
          className="max-h-[85vh] max-w-[90vw] rounded-lg object-contain shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        />

        {images.length > 1 && (
          <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2">
            {images.map(({ id }, i) => (
              <button
                key={id}
                type="button"
                className={`size-2 rounded-full transition-colors ${i === currentIndex ? "bg-white" : "bg-white/40 hover:bg-white/60"}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate(i);
                }}
                aria-label={`View image ${i + 1}`}
              />
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
