import { type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { useCallback, useMemo, useReducer, useState } from "react";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import type { Subtask, TaskDetail } from "@/shared/types/api";
import type { TaskDraftsState } from "@/web/components/task/detail/task-drafts";
import { useDndSensors } from "@/web/hooks/use-dnd-sensors";
import { sortByPosition } from "@/web/lib/sort-by-position";
import {
  createSubtask,
  deleteSubtask,
  editSubtask,
  type SubtaskEdit,
} from "@/web/lib/writes/subtasks";
import { useWrite } from "@/web/lib/writes/use-write";

interface UseTaskSubtasksOptions {
  task: TaskDetail;
  workspaceId: string;
  drafts: TaskDraftsState;
}

export function useTaskSubtasks({ task, workspaceId, drafts }: UseTaskSubtasksOptions) {
  const [{ subtask: newSubtaskTitle }, changeDrafts] = drafts;
  const subtaskSensors = useDndSensors();
  const create = useWrite(createSubtask);
  const edit = useWrite(editSubtask);
  const remove = useWrite(deleteSubtask);
  const [, showBeforeNextPaint] = useReducer((renders: number) => renders + 1, 0);

  const { subtasks } = task;
  const sortedSubtasks = useMemo(() => sortByPosition(subtasks), [subtasks]);
  const subtaskIds = useMemo(() => sortedSubtasks.map((s) => s.id), [sortedSubtasks]);

  const [activeSubtaskId, setActiveSubtaskId] = useState<string | null>(null);
  const activeSubtask = sortedSubtasks.find((s) => s.id === activeSubtaskId) ?? null;

  const setNewSubtaskTitle = useCallback(
    (subtask: string) => changeDrafts(() => ({ subtask })),
    [changeDrafts]
  );

  const handleEdit = useCallback(
    async (subtask: Subtask | undefined, fields: SubtaskEdit) => {
      if (subtask) await edit({ task, workspaceId, subtask, fields });
    },
    [edit, task, workspaceId]
  );

  const handleSubtaskToggle = useCallback(
    (subtask: Subtask) => handleEdit(subtask, { completed: !subtask.completed }),
    [handleEdit]
  );

  const handleRenameSubtask = useCallback(
    (subtaskId: string, title: string) => {
      const subtask = subtasks.find((s) => s.id === subtaskId);
      return handleEdit(subtask, { title });
    },
    [handleEdit, subtasks]
  );

  const handleAddSubtask = useCallback(async () => {
    const title = newSubtaskTitle.trim();
    if (!title) return;
    setNewSubtaskTitle("");
    const outcome = await create({ task, workspaceId, id: crypto.randomUUID(), title });
    if (outcome.status !== "refused") return;
    changeDrafts(({ subtask: typedSince }) => ({
      subtask: typedSince.trim() ? `${title} ${typedSince}` : title,
    }));
  }, [changeDrafts, create, newSubtaskTitle, setNewSubtaskTitle, task, workspaceId]);

  const handleDeleteSubtask = useCallback(
    async (subtaskId: string) => {
      const subtask = subtasks.find((s) => s.id === subtaskId);
      if (subtask) await remove({ task, workspaceId, subtask });
    },
    [remove, subtasks, task, workspaceId]
  );

  const handleSubtaskDragStart = useCallback((event: DragStartEvent) => {
    setActiveSubtaskId(event.active.id as string);
  }, []);

  const handleSubtaskDragEnd = useCallback(
    async ({ active, over }: DragEndEvent) => {
      setActiveSubtaskId(null);
      if (!over || active.id === over.id) return;
      const from = sortedSubtasks.findIndex((s) => s.id === active.id);
      const to = sortedSubtasks.findIndex((s) => s.id === over.id);
      if (from === -1 || to === -1) return;

      const reordered = arrayMove(sortedSubtasks, from, to);
      const position = generateKeyBetween(
        reordered[to - 1]?.position ?? null,
        reordered[to + 1]?.position ?? null
      );
      const reordering = handleEdit(sortedSubtasks[from], { position });
      showBeforeNextPaint();
      await reordering;
    },
    [handleEdit, sortedSubtasks]
  );

  return {
    drafts,
    subtaskSensors,
    sortedSubtasks,
    subtaskIds,
    activeSubtask,
    newSubtaskTitle,
    setNewSubtaskTitle,
    handleSubtaskToggle,
    handleAddSubtask,
    handleDeleteSubtask,
    handleRenameSubtask,
    handleSubtaskDragStart,
    handleSubtaskDragEnd,
  };
}
