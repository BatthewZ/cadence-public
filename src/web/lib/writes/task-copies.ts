import type { QueryClient } from "@tanstack/react-query";

import type { Task, TaskDetail } from "@/shared/types/api";
import { projectTaskGroupsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import {
  addRow,
  changeRow,
  detailIn,
  editCached,
  listIn,
  removeRow,
  type RowChange,
  rowsIn,
} from "./cached-rows";
import type { Applied } from "./define-write";
import { listsOnDashboards } from "./task-lists";

export interface TaskScope {
  taskId: string;
  projectId: string;
  workspaceId: string;
}

export type TaskChange = RowChange<Task>;

type TaskCopy = Task & { assigneeImage?: string | null; taskGroupName?: string };

const NO_CHANGE: TaskChange = { undo: () => undefined, confirm: () => undefined };

const inProject = (projectId: string) => listIn(projectTasksQuery(projectId).queryKey, "tasks");

const copiesOf = ({ taskId, projectId, workspaceId }: TaskScope) =>
  rowsIn<TaskCopy>(
    inProject(projectId),
    detailIn(taskQuery(taskId).queryKey, "task"),
    listsOnDashboards(queryKeys.projects.dashboard(projectId)),
    listsOnDashboards(queryKeys.workspaces.dashboard(workspaceId))
  );

function withDashboardFields(
  qc: QueryClient,
  projectId: string,
  fields: Partial<Task>
): Partial<TaskCopy> {
  const { assigneeAvatarUrl, taskGroupId } = fields;
  const group = qc
    .getQueryData(projectTaskGroupsQuery(projectId).queryKey)
    ?.taskGroups.find(({ id }) => id === taskGroupId);
  return {
    ...fields,
    ...(assigneeAvatarUrl !== undefined && { assigneeImage: assigneeAvatarUrl }),
    ...(group && { taskGroupName: group.name }),
  };
}

export function cachedTask(qc: QueryClient, { taskId, projectId }: TaskScope): Task | undefined {
  const listed = qc
    .getQueryData(projectTasksQuery(projectId).queryKey)
    ?.tasks.find((task) => task.id === taskId);
  return listed ?? qc.getQueryData(taskQuery(taskId).queryKey)?.task;
}

export function changeTask(qc: QueryClient, scope: TaskScope, fields: Partial<Task>): TaskChange {
  if (Object.keys(fields).length === 0) return NO_CHANGE;
  const { taskId, projectId } = scope;
  const shown = withDashboardFields(qc, projectId, fields);
  const { undo, confirm } = changeRow(qc, copiesOf(scope), taskId, shown);
  return { undo, confirm: (server) => confirm(withDashboardFields(qc, projectId, server)) };
}

type Counter = "subtaskCount" | "subtaskCompletedCount" | "commentCount" | "attachmentCount";

function editCounter(
  qc: QueryClient,
  { taskId, projectId }: TaskScope,
  counter: Counter,
  next: (count: number) => number
): void {
  const counted = <T extends Task>(task: T): T => ({
    ...task,
    [counter]: Math.max(0, next(task[counter] ?? 0)),
  });
  editCached(qc, projectTasksQuery(projectId).queryKey, ({ tasks }) => ({
    tasks: tasks.map((task) => (task.id === taskId ? counted(task) : task)),
  }));
  editCached(qc, taskQuery(taskId).queryKey, ({ task }) => ({
    task: counter in task ? counted(task) : task,
  }));
}

export function setCounts(
  qc: QueryClient,
  scope: TaskScope,
  counts: Partial<Record<Counter, number>>
): void {
  for (const [counter, count] of Object.entries(counts)) {
    editCounter(qc, scope, counter as Counter, () => count);
  }
}

export function shiftCount(
  qc: QueryClient,
  scope: TaskScope,
  counter: Counter,
  by: 1 | -1
): Applied {
  editCounter(qc, scope, counter, (count) => count + by);
  return { undo: () => editCounter(qc, scope, counter, (count) => count - by) };
}

export const removeTask = (qc: QueryClient, scope: TaskScope): Applied =>
  removeRow(qc, copiesOf(scope), scope.taskId);

export const addToProject = (qc: QueryClient, task: Task): TaskChange =>
  addRow(qc, rowsIn<Task>(inProject(task.projectId)), task);

export function insertTask(qc: QueryClient, scope: TaskScope, task: Task & TaskDetail): TaskChange {
  const detailKey = taskQuery(scope.taskId).queryKey;
  qc.setQueryData(detailKey, { task });
  const { undo, confirm } = addRow(qc, copiesOf(scope), task);
  return {
    confirm,
    undo: () => {
      undo();
      qc.removeQueries({ queryKey: detailKey, exact: true });
    },
  };
}

export function addNextOccurrence(qc: QueryClient, scope: TaskScope, next: Task): void {
  const previous = cachedTask(qc, scope);
  const isSamePerson = previous?.assigneeId === next.assigneeId;
  addToProject(qc, {
    ...next,
    assigneeName: next.assigneeName ?? (isSamePerson ? previous?.assigneeName : undefined),
    assigneeAvatarUrl:
      next.assigneeAvatarUrl ?? (isSamePerson ? previous?.assigneeAvatarUrl : undefined),
  });
}
