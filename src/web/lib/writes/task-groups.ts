import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import { mergedPosition } from "@/shared/lib/merged-positions";
import type { TaskGroup } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { projectTaskGroupsQuery, projectTasksQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { sortByPosition } from "@/web/lib/sort-by-position";

import { addRow, changeRow, listIn, listsUnder, removeRow, rowsIn } from "./cached-rows";
import { type Applied, defineWrite } from "./define-write";
import { type BodyOf, request } from "./endpoints";
import { changeTask } from "./task-copies";
import { nameOnDashboards } from "./workspaces-dashboards";

export interface TaskGroupInput {
  group: Pick<TaskGroup, "id" | "name" | "projectId">;
  workspaceId: string;
}

export type TaskGroupEdit = BodyOf<"PATCH /api/task-groups/:taskGroupId">;

const inProject = (projectId: string) =>
  listIn(projectTaskGroupsQuery(projectId).queryKey, "taskGroups");

export const acrossProjects = (workspaceId: string): QueryKey =>
  queryKeys.workspaces.taskGroups(workspaceId, []).slice(0, -1);

const copiesOf = ({ group, workspaceId }: TaskGroupInput) =>
  rowsIn<TaskGroup>(
    inProject(group.projectId),
    listsUnder(acrossProjects(workspaceId), "taskGroups"),
    nameOnDashboards(queryKeys.workspaces.dashboard(workspaceId), "taskGroupName", group.id),
    nameOnDashboards(queryKeys.projects.dashboard(group.projectId), "taskGroupName", group.id)
  );

const cachedGroups = (qc: QueryClient, projectId: string) =>
  qc.getQueryData(projectTaskGroupsQuery(projectId).queryKey)?.taskGroups ?? [];

function staleAfter({ group, workspaceId }: TaskGroupInput, answer: "sent" | "refused") {
  const { projectId } = group;
  return [
    acrossProjects(workspaceId),
    queryKeys.projects.dashboard(projectId),
    queryKeys.workspaces.dashboard(workspaceId),
    ...(answer === "refused" ? [queryKeys.projects.taskGroups(projectId)] : []),
  ];
}

const EDIT_VERBS: Record<keyof TaskGroupEdit, string> = {
  name: "Rename",
  color: "Recolor",
  isCompletionGroup: "Change the done setting of",
};

function editLabel(name: string, fields: TaskGroupEdit): string {
  const names = Object.keys(fields) as (keyof TaskGroupEdit)[];
  return `${names.length === 1 ? EDIT_VERBS[names[0]] : "Edit"} section “${name}”`;
}

export const createTaskGroup = defineWrite({
  request: ({ group, color }: TaskGroupInput & { color?: string }) =>
    request(
      "POST /api/projects/:projectId/task-groups",
      { projectId: group.projectId },
      { id: group.id, name: group.name, color },
      `Create section “${group.name}”`
    ),
  apply: (qc, { group, color }) => {
    const last = sortByPosition(cachedGroups(qc, group.projectId)).at(-1);
    const now = new Date().toISOString();
    return addRow(qc, rowsIn<TaskGroup>(inProject(group.projectId)), {
      ...group,
      color: color ?? null,
      isCompletionGroup: false,
      position: generateKeyBetween(last?.position ?? null, null),
      createdAt: now,
      updatedAt: now,
      taskCount: 0,
    });
  },
  settle: (_qc, { reply, applied }) => applied.confirm(reply.taskGroup),
  stale: staleAfter,
  refused: (error) => apiErrorMessage(error, "Failed to create section"),
});

export const editTaskGroup = defineWrite({
  request: ({ group, fields }: TaskGroupInput & { fields: TaskGroupEdit }) =>
    request(
      "PATCH /api/task-groups/:taskGroupId",
      { taskGroupId: group.id },
      fields,
      editLabel(group.name, fields)
    ),
  apply: (qc, input) => changeRow(qc, copiesOf(input), input.group.id, input.fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.taskGroup),
  stale: staleAfter,
  refused: (error) => apiErrorMessage(error, "Failed to update section"),
});

export const reorderTaskGroup = defineWrite({
  request: ({ group, position }: TaskGroupInput & { position: string }) =>
    request(
      "PATCH /api/task-groups/:taskGroupId/reorder",
      { taskGroupId: group.id },
      { position },
      `Reorder section “${group.name}”`
    ),
  apply: (qc, input) =>
    changeRow(qc, copiesOf(input), input.group.id, { position: input.position }),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.taskGroup),
  stale: staleAfter,
  refused: (error) => apiErrorMessage(error, "Failed to reorder section"),
});

export type DeleteTaskGroupInput = TaskGroupInput & { targetGroupId: string };

function moveTasks(qc: QueryClient, input: DeleteTaskGroupInput): Applied[] {
  const { group, workspaceId, targetGroupId } = input;
  const { projectId } = group;
  const tasks = sortByPosition(qc.getQueryData(projectTasksQuery(projectId).queryKey)?.tasks ?? []);
  const moved = tasks.filter((task) => task.taskGroupId === group.id);
  const last = tasks.filter((task) => task.taskGroupId === targetGroupId).at(-1);
  const taskCount = cachedGroups(qc, projectId).find(({ id }) => id === targetGroupId)?.taskCount;
  return [
    ...moved.map((task, i) =>
      changeTask(
        qc,
        { taskId: task.id, projectId, workspaceId },
        { taskGroupId: targetGroupId, position: mergedPosition(last?.position, i + 1) }
      )
    ),
    changeRow(
      qc,
      rowsIn<TaskGroup>(inProject(projectId)),
      targetGroupId,
      taskCount === undefined ? {} : { taskCount: taskCount + moved.length }
    ),
  ];
}

export const deleteTaskGroup = defineWrite({
  request: ({ group, targetGroupId }: DeleteTaskGroupInput) =>
    request(
      "DELETE /api/task-groups/:taskGroupId?targetGroupId=:targetGroupId",
      { taskGroupId: group.id, targetGroupId },
      undefined,
      `Delete section “${group.name}”`
    ),
  apply: (qc, input) => {
    const moves = moveTasks(qc, input);
    const removal = removeRow(qc, copiesOf(input), input.group.id);
    return {
      undo: () => {
        removal.undo();
        for (const move of moves) move.undo();
      },
    };
  },
  settle: () => undefined,
  stale: (input) => [
    ...staleAfter(input, "refused"),
    queryKeys.projects.tasks(input.group.projectId),
  ],
  refused: (error) => apiErrorMessage(error, "Failed to delete section"),
});
