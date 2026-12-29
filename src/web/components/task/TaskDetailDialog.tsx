import { useEffect, useId, useRef } from "react";

import { Dialog } from "@/web/components/ui/Dialog";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";

import { TaskDetailContent } from "./detail/TaskDetailContent";
import { useInnermostEscape } from "./detail/use-innermost-escape";
import { useReturnFocus } from "./detail/use-return-focus";

interface TaskDetailDialogProps {
  taskId: string;
  members: WorkspaceMember[];
  open: boolean;
  onClose: () => void;
}

export function TaskDetailDialog({ open, ...props }: TaskDetailDialogProps) {
  return open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ taskId, members, onClose }: Omit<TaskDetailDialogProps, "open">) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useReturnFocus(dialogRef, taskId);
  useInnermostEscape(dialogRef);

  useEffect(() => {
    // Not left on what showModal picks: that is replaced once the task has loaded.
    dialogRef.current?.focus();
  }, []);

  return (
    <Dialog
      ref={dialogRef}
      open
      onClose={onClose}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="max-w-[40rem] overflow-hidden p-0 focus:outline-none"
    >
      <div className="max-h-[80vh] overflow-y-auto">
        <TaskDetailContent
          taskId={taskId}
          titleId={titleId}
          members={members}
          onClose={onClose}
          onDeleted={onClose}
        />
      </div>
    </Dialog>
  );
}
