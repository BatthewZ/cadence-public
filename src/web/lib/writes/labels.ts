import { hashKey, type QueryClient, type QueryKey } from "@tanstack/react-query";

import type { TaskLabelInfo } from "@/shared/schemas/label";
import type { Label, LabelWithCount } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { projectLabelsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import {
  addRow,
  type CachedRows,
  changeRow,
  editCached,
  type EditRows,
  listIn,
  removeRow,
  type RowCopy,
  rowsIn,
} from "./cached-rows";
import { type Applied, defineWrite } from "./define-write";
import { request } from "./endpoints";
import { staleAfterTaskWrite, type TaskInput } from "./tasks";

type LabelledTask = { id: string; labels?: TaskLabelInfo[] };

function editLabelsOn<T extends LabelledTask>(task: T, key: QueryKey, change: EditRows): T {
  const labels = change(task.labels ?? [], `${hashKey(key)}:${task.id}`) as TaskLabelInfo[];
  return !task.labels && labels.length === 0 ? task : { ...task, labels };
}

function labelsOnCards(projectId: string, onlyTaskId?: string): RowCopy {
  const { queryKey } = projectTasksQuery(projectId);
  return {
    edit: (qc, change) =>
      editCached(qc, queryKey, (data) => ({
        ...data,
        tasks: data.tasks.map((task) =>
          onlyTaskId && task.id !== onlyTaskId ? task : editLabelsOn(task, queryKey, change)
        ),
      })),
  };
}

function labelsInPanel(taskId: string): RowCopy {
  const { queryKey } = taskQuery(taskId);
  return {
    edit: (qc, change) =>
      editCached(qc, queryKey, (data) => ({
        ...data,
        task: editLabelsOn(data.task, queryKey, change),
      })),
  };
}

const labelsInPanels: RowCopy = {
  edit: (qc, change) => {
    const details = qc.getQueryCache().findAll({
      queryKey: queryKeys.tasks.all,
      predicate: ({ queryKey }) => queryKey.length === taskQuery("").queryKey.length,
    });
    for (const { queryKey } of details) labelsInPanel(String(queryKey[1])).edit(qc, change);
  },
};

const labelList = (projectId: string): CachedRows<LabelWithCount> =>
  rowsIn(listIn(projectLabelsQuery(projectId).queryKey, "labels"));

const everyCopy = (projectId: string): CachedRows<LabelWithCount> =>
  rowsIn(...labelList(projectId).copies, labelsOnCards(projectId), labelsInPanels);

const labelsOn = ({ task }: TaskInput): CachedRows<TaskLabelInfo> =>
  rowsIn(labelsOnCards(task.projectId, task.id), labelsInPanel(task.id));

interface InProject {
  projectId: string;
  workspaceId: string;
}

function staleAfterLabelWrite(
  { projectId, workspaceId }: InProject,
  answer: "sent" | "refused"
): QueryKey[] {
  return [
    queryKeys.projects.labels(projectId),
    queryKeys.workspaces.labels(workspaceId),
    ...(answer === "refused" ? [queryKeys.projects.tasks(projectId), queryKeys.tasks.all] : []),
  ];
}

export interface NewLabelInput extends InProject {
  id: string;
  name: string;
  color: string;
}

export const createLabel = defineWrite({
  request: ({ projectId, id, name, color }: NewLabelInput) =>
    request(
      "POST /api/projects/:projectId/labels",
      { projectId },
      { id, name, color },
      `Add label “${name}”`
    ),
  apply: (qc, { projectId, id, name, color }) =>
    addRow(qc, labelList(projectId), {
      id,
      projectId,
      name,
      color,
      taskCount: 0,
      createdAt: new Date().toISOString(),
    }),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.label),
  stale: staleAfterLabelWrite,
  refused: (error) => apiErrorMessage(error, "Failed to create label"),
});

export interface LabelInput {
  label: Pick<Label, "id" | "projectId" | "name">;
  workspaceId: string;
}

const inProject = ({ label, workspaceId }: LabelInput): InProject => ({
  projectId: label.projectId,
  workspaceId,
});

export type LabelEdit = Partial<Pick<Label, "name" | "color">>;

export const editLabel = defineWrite({
  request: ({ label, fields }: LabelInput & { fields: LabelEdit }) =>
    request(
      "PATCH /api/projects/:projectId/labels/:labelId",
      { projectId: label.projectId, labelId: label.id },
      fields,
      fields.name ? `Rename label to “${fields.name}”` : `Recolor label “${label.name}”`
    ),
  apply: (qc, { label, fields }) => changeRow(qc, everyCopy(label.projectId), label.id, fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.label),
  stale: (input, answer) => staleAfterLabelWrite(inProject(input), answer),
  refused: (error) => apiErrorMessage(error, "Failed to update label"),
});

export const deleteLabel = defineWrite({
  request: ({ label }: LabelInput) =>
    request(
      "DELETE /api/projects/:projectId/labels/:labelId",
      { projectId: label.projectId, labelId: label.id },
      undefined,
      `Delete label “${label.name}”`
    ),
  apply: (qc, { label }) => removeRow(qc, everyCopy(label.projectId), label.id),
  settle: () => {},
  stale: (input, answer) => staleAfterLabelWrite(inProject(input), answer),
  refused: (error) => apiErrorMessage(error, "Failed to delete label"),
});

export interface TaskLabelInput extends TaskInput {
  label: TaskLabelInfo;
}

function carriesLabel(qc: QueryClient, input: TaskLabelInput): boolean {
  let carries = false;
  for (const copy of labelsOn(input).copies) {
    copy.edit(qc, (labels) => {
      carries ||= labels.some(({ id }) => id === input.label.id);
      return labels;
    });
  }
  return carries;
}

function countTasks(qc: QueryClient, { task, label }: TaskLabelInput, by: 1 | -1): void {
  editCached(qc, projectLabelsQuery(task.projectId).queryKey, (data) => ({
    ...data,
    labels: data.labels.map((l) =>
      l.id === label.id ? { ...l, taskCount: Math.max(0, l.taskCount + by) } : l
    ),
  }));
}

function putOn(qc: QueryClient, input: TaskLabelInput): void {
  const { id, name, color } = input.label;
  for (const copy of labelsOn(input).copies) {
    copy.edit(qc, (labels) =>
      labels.some((label) => label.id === id) ? labels : [...labels, { id, name, color }]
    );
  }
}

interface LabelOnTask {
  id: string;
  carried: boolean;
}

const idOf = ({ task, label }: TaskLabelInput) => `${task.id}:${label.id}`;

function labelOnTask(input: TaskLabelInput): CachedRows<LabelOnTask> {
  let removal: Applied | undefined;
  return rowsIn({
    edit: (qc, change) => {
      const row: LabelOnTask = { id: idOf(input), carried: carriesLabel(qc, input) };
      const [{ carried }] = change([row], row.id) as LabelOnTask[];
      if (carried === row.carried) return;
      if (!carried) removal = removeRow(qc, labelsOn(input), input.label.id);
      else if (removal) removal.undo();
      else putOn(qc, input);
      countTasks(qc, input, carried ? 1 : -1);
    },
  });
}

const setCarried = (qc: QueryClient, input: TaskLabelInput, carried: boolean): Applied =>
  changeRow(qc, labelOnTask(input), idOf(input), { carried });

const staleAfterAssignment = (input: TaskLabelInput, answer: "sent" | "refused"): QueryKey[] => [
  ...staleAfterTaskWrite(input, answer),
  queryKeys.projects.labels(input.task.projectId),
];

export const assignLabel = defineWrite({
  request: ({ task, label }: TaskLabelInput) =>
    request(
      "POST /api/tasks/:taskId/labels",
      { taskId: task.id },
      { labelId: label.id },
      `Add label “${label.name}” to “${task.title}”`
    ),
  apply: (qc, input) => setCarried(qc, input, true),
  settle: () => {},
  stale: staleAfterAssignment,
  refused: (error) => apiErrorMessage(error, "Failed to update label"),
});

export const unassignLabel = defineWrite({
  request: ({ task, label }: TaskLabelInput) =>
    request(
      "DELETE /api/tasks/:taskId/labels/:labelId",
      { taskId: task.id, labelId: label.id },
      undefined,
      `Remove label “${label.name}” from “${task.title}”`
    ),
  apply: (qc, input) => setCarried(qc, input, false),
  settle: () => {},
  stale: staleAfterAssignment,
  refused: (error) => apiErrorMessage(error, "Failed to update label"),
});
