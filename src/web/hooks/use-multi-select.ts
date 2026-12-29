import { type MouseEvent, useCallback, useEffect, useState } from "react";

interface UseMultiSelectReturn {
  selectedIds: Set<string>;
  handleToggleSelect: (taskId: string, e?: MouseEvent) => void;
  handleClearSelection: () => void;
}

export function useMultiSelect(): UseMultiSelectReturn {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const handleToggleSelect = useCallback((taskId: string, e?: MouseEvent) => {
    if (e) {
      e.preventDefault();
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        handleClearSelection();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedIds.size, handleClearSelection]);

  return { selectedIds, handleToggleSelect, handleClearSelection };
}
