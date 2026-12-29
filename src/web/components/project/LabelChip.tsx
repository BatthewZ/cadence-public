import type {
  CSSProperties,
  MouseEventHandler,
  PointerEventHandler,
  TouchEventHandler,
} from "react";

import type { TaskLabelInfo } from "@/shared/schemas/label";

interface LabelChipProps {
  label: TaskLabelInfo;
  size?: "sm" | "default";
  className?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onMouseDown?: MouseEventHandler<HTMLButtonElement>;
  onTouchStart?: TouchEventHandler<HTMLButtonElement>;
}

export function LabelChip({
  label: lbl,
  size = "default",
  className,
  onClick,
  onPointerDown,
  onMouseDown,
  onTouchStart,
}: LabelChipProps) {
  const sizeClass =
    size === "sm"
      ? "label-chip inline-flex items-center px-1.5 py-0.5 rounded text-[0.625rem] font-medium leading-none"
      : "label-chip task-label-picker__chip";
  const style = {
    "--label-color": lbl.color,
    backgroundColor: lbl.color + "20",
    color: lbl.color,
  } as CSSProperties;

  if (onClick) {
    return (
      <button
        type="button"
        aria-label={`Filter by label: ${lbl.name}`}
        className={`${sizeClass} cursor-pointer transition-shadow hover:ring-1 hover:ring-current ${className ?? ""}`}
        style={style}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onMouseDown={onMouseDown}
        onTouchStart={onTouchStart}
      >
        {lbl.name}
      </button>
    );
  }

  return (
    <span className={`${sizeClass} ${className ?? ""}`} style={style}>
      {lbl.name}
    </span>
  );
}
