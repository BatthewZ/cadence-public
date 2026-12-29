import { useState } from "react";

import type { Task } from "@/shared/types/api";
import type { TaskPriority } from "@/shared/types/roles";
import {
  type Assignee,
  assignTask,
  completeTask,
  deleteTask,
  editTask,
  moveTask,
} from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";

export type ActionableTask = Pick<Task, "id" | "title" | "projectId" | "taskGroupId" | "position">;

export function useTaskActions({
  task,
  workspaceId,
}: {
  task: ActionableTask;
  workspaceId: string;
}) {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const edit = useWrite(editTask);
  const assign = useWrite(assignTask);
  const complete = useWrite(completeTask);
  const move = useWrite(moveTask);
  const remove = useWrite(deleteTask);
  const input = { task, workspaceId };

  return {
    handlePriorityChange: (priority: TaskPriority) => edit({ ...input, fields: { priority } }),
    handleDueDateChange: (dueDate: string | null) => edit({ ...input, fields: { dueDate } }),
    handleAssigneeChange: (assignee: Assignee | null) => assign({ ...input, assignee }),
    handleCompleteChange: (completed: boolean) => complete({ ...input, complete: completed }),
    handleMoveToGroup: async (taskGroupId: string) => {
      if (taskGroupId === task.taskGroupId) return;
      await move({ ...input, taskGroupId, position: task.position });
    },
    handleDeleteConfirm: async () => {
      setDeleting(true);
      setShowDeleteDialog(false);
      await remove(input);
      setDeleting(false);
    },
    deleting,
    showDeleteDialog,
    setShowDeleteDialog,
  };
}
