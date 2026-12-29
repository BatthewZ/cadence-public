import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import { completionAfterMove, completionTarget } from "@/shared/lib/task-completion";
import type { Task, TaskCompletionResponse, TaskDetail } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { projectTaskGroupsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { sortByPosition } from "@/web/lib/sort-by-position";

import { defineWrite } from "./define-write";
import { type BodyOf, request } from "./endpoints";
import {
  addNextOccurrence,
  cachedTask,
  changeTask,
  insertTask,
  removeTask,
  type TaskChange,
  type TaskScope,
} from "./task-copies";
import { TASK_TEXTS } from "./text-limits";

export interface TaskInput {
  task: Pick<Task, "id" | "title" | "projectId">;
  workspaceId: string;
}

export type TaskEdit = Omit<BodyOf<"PATCH /api/tasks/:taskId">, "assigneeId" | "descriptionBase">;

export interface Assignee {
  id: string;
  name: string;
  image?: string | null;
}

export const scopeOf = ({ task, workspaceId }: TaskInput): TaskScope => ({
  taskId: task.id,
  projectId: task.projectId,
  workspaceId,
});

export function staleAfterTaskWrite(input: TaskInput, answer: "sent" | "refused"): QueryKey[] {
  const { id, projectId } = input.task;
  return [
    queryKeys.tasks.detail(id),
    queryKeys.projects.dashboard(projectId),
    queryKeys.projects.activity(projectId),
    queryKeys.workspaces.dashboard(input.workspaceId),
    queryKeys.workspaces.activity(input.workspaceId),
    ...(answer === "refused" ? [queryKeys.projects.tasks(projectId)] : []),
  ];
}

const EDIT_VERBS: Record<keyof TaskEdit, string> = {
  title: "Rename",
  description: "Edit description of",
  priority: "Set priority of",
  dueDate: "Set due date of",
  startDate: "Set start date of",
  cost: "Set cost of",
  icon: "Set icon of",
  recurrenceRule: "Set repeat of",
  coverImagePosition: "Edit",
};

function editLabel(title: string, fields: TaskEdit): string {
  const names = Object.keys(fields) as (keyof TaskEdit)[];
  return `${names.length === 1 ? EDIT_VERBS[names[0]] : "Edit"} “${title}”`;
}

export interface EditTaskInput extends TaskInput {
  fields: TaskEdit;
  descriptionBase?: string | null;
}

export const editTask = defineWrite({
  request: ({ task, fields, descriptionBase }: EditTaskInput) =>
    request(
      "PATCH /api/tasks/:taskId",
      { taskId: task.id },
      descriptionBase === undefined ? fields : { ...fields, descriptionBase },
      editLabel(task.title, fields)
    ),
  apply: (qc, input) => changeTask(qc, scopeOf(input), input.fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.task),
  stale: staleAfterTaskWrite,
  refused: "Failed to update task",
  texts: TASK_TEXTS,
});

export const assignTask = defineWrite({
  request: ({ task, assignee }: TaskInput & { assignee: Assignee | null }) =>
    request(
      "PATCH /api/tasks/:taskId",
      { taskId: task.id },
      { assigneeId: assignee?.id ?? null },
      `Assign “${task.title}”`
    ),
  apply: (qc, input) => {
    const { assignee } = input;
    const scope = scopeOf(input);
    const isAlreadyTheirs = cachedTask(qc, scope)?.assigneeId === (assignee?.id ?? null);
    const fields = {
      assigneeId: assignee?.id ?? null,
      assigneeName: assignee?.name ?? null,
      assigneeAvatarUrl: assignee?.image ?? null,
    };
    return changeTask(qc, scope, isAlreadyTheirs ? {} : fields);
  },
  settle: (_qc, { reply, applied }) => applied.confirm(reply.task),
  stale: staleAfterTaskWrite,
  refused: "Failed to update assignee",
});

const completionFields = (completed: boolean) => ({
  completed,
  completedAt: completed ? new Date().toISOString() : null,
});

const cachedGroups = (qc: QueryClient, projectId: string) =>
  qc.getQueryData(projectTaskGroupsQuery(projectId).queryKey)?.taskGroups ?? [];

function cachedTasksIn(qc: QueryClient, projectId: string, groupId: string): Task[] {
  const tasks = qc.getQueryData(projectTasksQuery(projectId).queryKey)?.tasks ?? [];
  return sortByPosition(tasks.filter((task) => task.taskGroupId === groupId));
}

function settleTransition(
  qc: QueryClient,
  sent: { reply: TaskCompletionResponse; input: TaskInput; applied: TaskChange }
): void {
  const { reply, input, applied } = sent;
  const scope = scopeOf(input);
  applied.confirm(reply.task);
  if (reply.nextRecurringTask) addNextOccurrence(qc, scope, reply.nextRecurringTask);
  if (reply.removedRecurringTaskId) {
    removeTask(qc, { ...scope, taskId: reply.removedRecurringTaskId });
  }
}

export const completeTask = defineWrite({
  request: ({ task, complete }: TaskInput & { complete: boolean }) =>
    request(
      complete ? "POST /api/tasks/:taskId/complete" : "POST /api/tasks/:taskId/uncomplete",
      { taskId: task.id },
      {},
      `${complete ? "Complete" : "Reopen"} “${task.title}”`
    ),
  apply: (qc, input) => {
    const scope = scopeOf(input);
    const { projectId } = scope;
    const task = cachedTask(qc, scope);
    if (task?.completed === input.complete) return changeTask(qc, scope, {});
    const target =
      task && completionTarget(cachedGroups(qc, projectId), task.taskGroupId, input.complete);
    return changeTask(qc, scope, {
      ...completionFields(input.complete),
      ...(target && {
        taskGroupId: target,
        position: generateKeyBetween(
          null,
          cachedTasksIn(qc, projectId, target).at(0)?.position ?? null
        ),
      }),
    });
  },
  settle: settleTransition,
  stale: staleAfterTaskWrite,
  refused: "Failed to update task",
});

export type MoveTaskInput = TaskInput & BodyOf<"PATCH /api/tasks/:taskId/move">;

export const moveTask = defineWrite({
  request: ({ task, taskGroupId, position }: MoveTaskInput) =>
    request(
      "PATCH /api/tasks/:taskId/move",
      { taskId: task.id },
      { taskGroupId, position },
      `Move “${task.title}”`
    ),
  apply: (qc, input) => {
    const { taskGroupId, position } = input;
    const scope = scopeOf(input);
    const task = cachedTask(qc, scope);
    const groups = cachedGroups(qc, scope.projectId);
    const from = groups.find((group) => group.id === task?.taskGroupId);
    const to = groups.find((group) => group.id === taskGroupId);
    const completed = task && from && to && completionAfterMove(from, to, task.completed);
    return changeTask(qc, scope, {
      position,
      ...(taskGroupId !== task?.taskGroupId && { taskGroupId }),
      ...(completed !== undefined && completed !== task?.completed && completionFields(completed)),
    });
  },
  settle: settleTransition,
  stale: staleAfterTaskWrite,
  refused: "Failed to move task",
});

export const deleteTask = defineWrite({
  request: ({ task }: TaskInput) =>
    request("DELETE /api/tasks/:taskId", { taskId: task.id }, undefined, `Delete “${task.title}”`),
  apply: (qc, input) => removeTask(qc, scopeOf(input)),
  settle: (qc, { input }) =>
    qc.removeQueries({ queryKey: taskQuery(input.task.id).queryKey, type: "inactive" }),
  stale: staleAfterTaskWrite,
  refused: "Failed to delete task",
});

export interface NewTaskInput extends TaskInput {
  taskGroupId: string;
  creator: Assignee | undefined;
  assignToCreator: boolean;
}

function newTask(qc: QueryClient, input: NewTaskInput): Task & TaskDetail {
  const { task, taskGroupId, creator, assignToCreator } = input;
  const { id, projectId, title } = task;
  const group = cachedGroups(qc, projectId).find((g) => g.id === taskGroupId);
  const completed = group?.isCompletionGroup ?? false;
  const lastPosition = cachedTasksIn(qc, projectId, taskGroupId).at(-1)?.position ?? null;
  const assignee = assignToCreator ? creator : undefined;
  const now = new Date().toISOString();
  return {
    id,
    projectId,
    title,
    description: null,
    taskGroupId,
    assigneeId: assignee?.id ?? null,
    assigneeName: assignee?.name ?? null,
    assigneeAvatarUrl: assignee?.image ?? null,
    priority: "none",
    completed,
    completedAt: completed ? now : null,
    completedBy: completed ? (creator?.id ?? null) : null,
    startDate: null,
    dueDate: null,
    cost: null,
    position: generateKeyBetween(lastPosition, null),
    icon: null,
    coverImageKey: null,
    coverUnsplash: null,
    coverImagePosition: null,
    subtasks: [],
    subtaskCount: 0,
    subtaskCompletedCount: 0,
    commentCount: 0,
    attachmentCount: 0,
    labels: [],
    recurrenceRule: null,
    recurrenceParentId: null,
    recurrenceSeriesId: null,
    sourceUid: null,
    createdAt: now,
    updatedAt: now,
  };
}

export const createTask = defineWrite({
  request: ({ task, taskGroupId }: NewTaskInput) =>
    request(
      "POST /api/projects/:projectId/tasks",
      { projectId: task.projectId },
      { id: task.id, title: task.title, taskGroupId },
      `Create “${task.title}”`
    ),
  apply: (qc, input) => insertTask(qc, scopeOf(input), newTask(qc, input)),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.task),
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to create task"),
  texts: TASK_TEXTS,
});
