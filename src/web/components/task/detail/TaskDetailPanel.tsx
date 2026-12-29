import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useClickOutside } from "@/web/hooks/use-click-outside";
import { cn } from "@/web/util/style/style";

import { TaskDetailContent } from "./TaskDetailContent";
import { useInnermostEscape } from "./use-innermost-escape";
import { useReturnFocus } from "./use-return-focus";

const SLIDE_OUT_MS = 200;

export function TaskDetailPanel() {
  const [searchParams] = useSearchParams();
  const taskId = searchParams.get("task");
  return taskId ? <OpenPanel taskId={taskId} /> : null;
}

function OpenPanel({ taskId }: { taskId: string }) {
  const [, setSearchParams] = useSearchParams();
  const { members } = useWorkspace();
  const panelRef = useRef<HTMLElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const titleId = useId();
  const [visible, setVisible] = useState(false);
  useReturnFocus(panelRef, taskId);
  useInnermostEscape(panelRef);

  const removeFromUrl = useCallback(() => {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.delete("task");
      return next;
    });
  }, [setSearchParams]);

  const close = useCallback(() => {
    const taskInUrl = new URLSearchParams(window.location.search).get("task");
    const hasSwitchedTask = taskInUrl !== null && taskInUrl !== taskId;
    if (hasSwitchedTask) return;
    setVisible(false);
    clearTimeout(closing.current);
    closing.current = setTimeout(removeFromUrl, SLIDE_OUT_MS);
  }, [removeFromUrl, taskId]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    const panel = panelRef.current;
    if (!panel?.contains(document.activeElement)) panel?.focus({ preventScroll: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(closing.current);
    };
  }, [taskId]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      const isTaken = event.defaultPrevented || document.querySelector("dialog[open]") !== null;
      if (event.key === "Escape" && !isTaken) close();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [close]);

  useClickOutside(panelRef, close);

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={cn(
        "fixed inset-y-0 right-0 z-40 w-full max-w-full overflow-y-auto border-l border-border-default bg-surface-0 shadow-xl transition-transform duration-200 ease-out focus:outline-none sm:w-120",
        visible ? "translate-x-0" : "translate-x-full"
      )}
    >
      <TaskDetailContent
        taskId={taskId}
        titleId={titleId}
        members={members}
        onClose={close}
        onDeleted={removeFromUrl}
      />
    </aside>
  );
}
