import type { KeyboardEvent } from "react";

export function leaveTextOnEscape(event: KeyboardEvent, text: string): void {
  if (event.key !== "Escape" || event.defaultPrevented || !text.trim()) return;
  event.preventDefault();
  if (event.target instanceof HTMLElement) event.target.blur();
}
