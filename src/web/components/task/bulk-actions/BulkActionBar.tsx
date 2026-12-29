import { useQueryClient } from "@tanstack/react-query";
import { Copy, Trash2, X } from "lucide-react";
import { useState } from "react";

import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Button } from "@/web/components/ui/Button";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { IconButton } from "@/web/components/ui/IconButton";
import { Text } from "@/web/components/ui/Text";
import { useToast } from "@/web/components/ui/ToastContext";
import { useProject } from "@/web/contexts/ProjectContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { apiErrorMessage } from "@/web/lib/api/client";
import type { WriteOutcome } from "@/web/lib/writes/define-write";
import { duplicateTasks } from "@/web/lib/writes/duplicate-tasks";
import {
  type Assignee,
  assignTask,
  deleteTask,
  editTask,
  moveTask,
  type TaskEdit,
} from "@/web/lib/writes/tasks";
import { useBulkWrite } from "@/web/lib/writes/use-write";

import { DueDatePopover } from "../DueDatePopover";
import { AssignDropdown } from "./AssignDropdown";
import { MoveToGroupDropdown } from "./MoveToGroupDropdown";
import { PriorityDropdown } from "./PriorityDropdown";

interface BulkActionBarProps {
  selectedIds: Set<string>;
  onClearSelection: () => void;
}

const countOf = (count: number) => `${count} task${count === 1 ? "" : "s"}`;

export function BulkActionBar({ selectedIds, onClearSelection }: BulkActionBarProps) {
  const { project, tasks, members, taskGroups } = useProject();
  const { canEditTasks } = useProjectPermissions(project.id);
  const { members: workspaceMembers } = useWorkspace();
  const { toast } = useToast();
  const qc = useQueryClient();
  const editAll = useBulkWrite(editTask);
  const assignAll = useBulkWrite(assignTask);
  const moveAll = useBulkWrite(moveTask);
  const deleteAll = useBulkWrite(deleteTask);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const duplicateOnlineOnly = useOnlineOnly();
  const [deleting, setDeleting] = useState(false);

  const count = selectedIds.size;
  if (count === 0 || !canEditTasks) return null;

  const selected = tasks
    .filter((task) => selectedIds.has(task.id))
    .map((task) => ({ task, workspaceId: project.workspaceId }));

  const people = workspaceMembers.length > 0 ? workspaceMembers : members;
  const assignees: Assignee[] = people.map(({ userId, user }) => ({
    id: userId,
    name: user.name,
    image: user.image,
  }));

  function report(outcomes: WriteOutcome<unknown>[], done: string, verb: string): boolean {
    const refused = outcomes.filter(({ status }) => status === "refused").length;
    if (refused === 0) {
      toast(`${done} ${countOf(outcomes.length)}`, { variant: "success" });
      return true;
    }
    const which =
      refused === outcomes.length ? "tasks" : `${refused} of ${countOf(outcomes.length)}`;
    toast(`Failed to ${verb} ${which}`, { variant: "error" });
    return false;
  }

  async function handleBulkEdit(fields: TaskEdit) {
    const outcomes = await editAll(selected.map((input) => ({ ...input, fields })));
    if (report(outcomes, "Updated", "update")) onClearSelection();
  }

  async function handleBulkAssign(assignee: Assignee | null) {
    const outcomes = await assignAll(selected.map((input) => ({ ...input, assignee })));
    if (report(outcomes, "Updated", "update")) onClearSelection();
  }

  async function handleBulkMoveToGroup(taskGroupId: string) {
    const outcomes = await moveAll(
      selected.map((input) => ({ ...input, taskGroupId, position: input.task.position }))
    );
    if (report(outcomes, "Moved", "move")) onClearSelection();
  }

  async function handleBulkDuplicate() {
    try {
      await duplicateTasks(qc, selected);
      toast(`Duplicated ${countOf(selected.length)}`, { variant: "success" });
      onClearSelection();
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to duplicate tasks"), { variant: "error" });
    }
  }

  async function handleBulkDelete() {
    setDeleting(true);
    setShowDeleteDialog(false);
    onClearSelection();
    const outcomes = await deleteAll(selected);
    setDeleting(false);
    report(outcomes, "Deleted", "delete");
  }

  return (
    <>
      <div
        className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-surface-0 border border-border-default shadow-xl fade-up"
        role="toolbar"
        aria-label="Bulk actions"
      >
        <Text variant="body-2" weight="semibold" className="whitespace-nowrap mr-1">
          {count} selected
        </Text>

        <div className="w-px h-5 bg-border-default" />

        <PriorityDropdown onSelect={(priority) => void handleBulkEdit({ priority })} />

        <AssignDropdown
          members={assignees}
          onSelect={(assignee) => void handleBulkAssign(assignee)}
        />

        <MoveToGroupDropdown
          taskGroups={taskGroups}
          onSelect={(id) => void handleBulkMoveToGroup(id)}
        />

        <DueDatePopover onSelect={(dueDate) => void handleBulkEdit({ dueDate })} />

        <Button
          variant="ghost"
          size="sm"
          onClick={() => void handleBulkDuplicate()}
          disabled={duplicateOnlineOnly.disabled}
          title={duplicateOnlineOnly.title}
        >
          <Copy size={14} />
          <span className="hidden sm:inline ml-1">Duplicate</span>
        </Button>

        <div className="w-px h-5 bg-border-default" />

        <Button
          variant="ghost"
          size="sm"
          className="text-status-error hover:bg-status-error/10"
          onClick={() => setShowDeleteDialog(true)}
        >
          <Trash2 size={14} />
          <span className="hidden sm:inline ml-1">Delete</span>
        </Button>

        <div className="w-px h-5 bg-border-default" />

        <IconButton aria-label="Clear selection" className="size-7" onClick={onClearSelection}>
          <X size={14} />
        </IconButton>
      </div>

      <ConfirmDialog
        open={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={() => void handleBulkDelete()}
        title="Delete tasks"
        confirming={deleting}
      >
        Are you sure you want to delete {countOf(count)}? This action cannot be undone.
      </ConfirmDialog>
    </>
  );
}
