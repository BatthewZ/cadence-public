import { forwardRef } from "react";

import { cn } from "@/web/util/style/style";

export type ToggleProps = {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  tone?: "accent" | "success";
  size?: "sm" | "md";
  className?: string;
};

const SIZES = {
  sm: {
    track: "h-5 w-9",
    thumb: "size-3.5",
    thumbOn: "translate-x-[18px]",
    thumbOff: "translate-x-0.5",
  },
  md: {
    track: "h-6 w-11",
    thumb: "size-4",
    thumbOn: "translate-x-6",
    thumbOff: "translate-x-1",
  },
} as const;

const TONES = {
  accent: "bg-accent",
  success: "bg-status-success",
} as const;

export const Toggle = forwardRef<HTMLButtonElement, ToggleProps>(function Toggle(
  { checked, onCheckedChange, disabled, id, tone = "accent", size = "md", className, ...aria },
  ref
) {
  const sz = SIZES[size];
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onCheckedChange(!checked);
      }}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full transition-colors",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-50",
        sz.track,
        checked ? TONES[tone] : "bg-border-default",
        className
      )}
      {...aria}
    >
      <span
        className={cn(
          "inline-block transform rounded-full bg-white shadow-sm transition-transform",
          sz.thumb,
          checked ? sz.thumbOn : sz.thumbOff
        )}
      />
    </button>
  );
});
