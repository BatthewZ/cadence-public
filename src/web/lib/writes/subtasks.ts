import type { QueryClient } from "@tanstack/react-query";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import type { Subtask } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { taskQuery } from "@/web/lib/queries";
import { sortByPosition } from "@/web/lib/sort-by-position";

import { addRow, type CachedRows, changeRow, editCached, removeRow, rowsIn } from "./cached-rows";
import { defineWrite } from "./define-write";
import { request } from "./endpoints";
import { setCounts } from "./task-copies";
import { scopeOf, staleAfterTaskWrite, type TaskInput } from "./tasks";
import { SUBTASK_TEXTS } from "./text-limits";

export type SubtaskEdit = Partial<Pick<Subtask, "title" | "completed" | "position">>;

const subtasksIn = (qc: QueryClient, { task }: TaskInput): Subtask[] | undefined =>
  qc.getQueryData(taskQuery(task.id).queryKey)?.task.subtasks;

function subtasksOf(input: TaskInput): CachedRows<Subtask> {
  const { queryKey } = taskQuery(input.task.id);
  return rowsIn<Subtask>({
    takesNewRows: true,
    edit: (qc, change) => {
      const before = subtasksIn(qc, input);
      editCached(qc, queryKey, (cached) => {
        const subtasks = change(cached.task.subtasks, input.task.id) as Subtask[];
        return { ...cached, task: { ...cached.task, subtasks } };
      });
      const subtasks = subtasksIn(qc, input);
      if (!subtasks || subtasks === before) return;
      setCounts(qc, scopeOf(input), {
        subtaskCount: subtasks.length,
        subtaskCompletedCount: subtasks.filter(({ completed }) => completed).length,
      });
    },
  });
}

export const createSubtask = defineWrite({
  request: ({ task, id, title }: TaskInput & { id: string; title: string }) =>
    request(
      "POST /api/tasks/:taskId/subtasks",
      { taskId: task.id },
      { id, title },
      `Add subtask “${title}”`
    ),
  apply: (qc, input) => {
    const { id, title, task } = input;
    const last = sortByPosition(subtasksIn(qc, input) ?? []).at(-1);
    return addRow(qc, subtasksOf(input), {
      id,
      taskId: task.id,
      title,
      completed: false,
      position: generateKeyBetween(last?.position ?? null, null),
      createdAt: new Date().toISOString(),
    });
  },
  settle: (_qc, { reply, applied }) => applied.confirm(reply.subtask),
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to add subtask"),
  texts: SUBTASK_TEXTS,
});

export interface SubtaskInput extends TaskInput {
  subtask: Pick<Subtask, "id" | "title">;
}

function editVerb({ completed, position }: SubtaskEdit): string {
  if (completed !== undefined) return completed ? "Complete" : "Reopen";
  return position === undefined ? "Rename" : "Reorder";
}

export const editSubtask = defineWrite({
  request: ({ subtask, fields }: SubtaskInput & { fields: SubtaskEdit }) =>
    request(
      "PATCH /api/subtasks/:subtaskId",
      { subtaskId: subtask.id },
      fields,
      `${editVerb(fields)} subtask “${subtask.title}”`
    ),
  apply: (qc, input) => changeRow(qc, subtasksOf(input), input.subtask.id, input.fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.subtask),
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to update subtask"),
  texts: SUBTASK_TEXTS,
});

export const deleteSubtask = defineWrite({
  request: ({ subtask }: SubtaskInput) =>
    request(
      "DELETE /api/subtasks/:subtaskId",
      { subtaskId: subtask.id },
      undefined,
      `Delete subtask “${subtask.title}”`
    ),
  apply: (qc, input) => removeRow(qc, subtasksOf(input), input.subtask.id),
  settle: () => {},
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to delete subtask"),
});
