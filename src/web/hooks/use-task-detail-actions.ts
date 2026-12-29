import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { TaskCompletionResponse, TaskDetail } from "@/shared/types/api";
import { useToast } from "@/web/components/ui/ToastContext";
import { apiErrorMessage } from "@/web/lib/api/client";
import type { WriteOutcome } from "@/web/lib/writes/define-write";
import { duplicateTasks } from "@/web/lib/writes/duplicate-tasks";
import {
  type Assignee,
  assignTask,
  completeTask,
  deleteTask,
  moveTask,
} from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";

interface UseTaskDetailActionsOptions {
  task: TaskDetail;
  workspaceId: string;
  onDeleted: () => void;
}

export function useTaskDetailActions({
  task,
  workspaceId,
  onDeleted,
}: UseTaskDetailActionsOptions) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const complete = useWrite(completeTask);
  const move = useWrite(moveTask);
  const assign = useWrite(assignTask);
  const remove = useWrite(deleteTask);

  function announceOccurrences(outcome: WriteOutcome<TaskCompletionResponse>) {
    if (outcome.status !== "sent") return;
    if (outcome.reply.nextRecurringTask) toast("Next occurrence created", { variant: "success" });
    if (outcome.reply.removedRecurringTaskId) toast("Next occurrence removed", { variant: "info" });
  }

  return {
    toggleComplete: async () =>
      announceOccurrences(await complete({ task, workspaceId, complete: !task.completed })),
    moveTo: async (taskGroupId: string) => {
      if (taskGroupId === task.taskGroupId) return;
      announceOccurrences(await move({ task, workspaceId, taskGroupId, position: task.position }));
    },
    assignTo: async (assignee: Assignee | null) => {
      await assign({ task, workspaceId, assignee });
    },
    duplicate: async () => {
      try {
        await duplicateTasks(qc, [{ task, workspaceId }]);
        toast("Task duplicated", { variant: "success" });
      } catch (error) {
        toast(apiErrorMessage(error, "Failed to duplicate task"), { variant: "error" });
      }
    },
    isConfirmingDelete,
    askToDelete: () => setIsConfirmingDelete(true),
    keep: () => setIsConfirmingDelete(false),
    deleteForGood: async () => {
      setIsConfirmingDelete(false);
      onDeleted();
      const outcome = await remove({ task, workspaceId });
      if (outcome.status !== "refused") toast("Task deleted", { variant: "success" });
    },
  };
}
