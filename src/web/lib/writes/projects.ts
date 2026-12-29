import type { QueryKey } from "@tanstack/react-query";

import type { Project } from "@/web/contexts/ProjectContext";
import { apiErrorMessage } from "@/web/lib/api/client";
import { projectQuery, workspaceProjectsQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { changeRow, detailIn, listIn, rowsIn } from "./cached-rows";
import { defineWrite } from "./define-write";
import { type BodyOf, type ReplyOf, request } from "./endpoints";
import { acrossProjects } from "./task-groups";
import { nameOnDashboards } from "./workspaces-dashboards";

export interface ProjectInput {
  project: Pick<Project, "id" | "name" | "workspaceId">;
}

export type ProjectEdit = BodyOf<"PATCH /api/projects/:projectId">;
type ProjectRow = ReplyOf<"PATCH /api/projects/:projectId">["project"];

export const projectCopies = ({ id, workspaceId }: ProjectInput["project"]) =>
  rowsIn<ProjectRow>(
    detailIn(projectQuery(id).queryKey, "project"),
    listIn(workspaceProjectsQuery(workspaceId).queryKey, "projects"),
    nameOnDashboards(queryKeys.workspaces.dashboard(workspaceId), "projectName", id)
  );

const EDIT_VERBS: Record<keyof ProjectEdit, string> = {
  name: "Rename",
  description: "Edit description of",
  status: "Change status of",
  icon: "Change icon of",
  coverImagePosition: "Reposition cover of",
  theme: "Change theme of",
  budget: "Set budget of",
  autoAssignCreator: "Change task assignment in",
};

function editLabel(name: string, fields: ProjectEdit): string {
  const names = Object.keys(fields) as (keyof ProjectEdit)[];
  return `${names.length === 1 ? EDIT_VERBS[names[0]] : "Edit"} project “${name}”`;
}

export function staleAfterProjectWrite(
  { project }: ProjectInput,
  answer: "sent" | "refused"
): QueryKey[] {
  const { id, workspaceId } = project;
  return [
    queryKeys.projects.dashboard(id),
    queryKeys.workspaces.dashboard(workspaceId),
    ...(answer === "refused"
      ? [queryKeys.projects.detail(id), queryKeys.workspaces.projects(workspaceId)]
      : []),
  ];
}

export const editProject = defineWrite({
  request: ({ project, fields }: ProjectInput & { fields: ProjectEdit }) =>
    request(
      "PATCH /api/projects/:projectId",
      { projectId: project.id },
      fields,
      editLabel(project.name, fields)
    ),
  apply: (qc, { project, fields }) => changeRow(qc, projectCopies(project), project.id, fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.project),
  stale: (input, answer) => [
    ...staleAfterProjectWrite(input, answer),
    ...("name" in input.fields ? [acrossProjects(input.project.workspaceId)] : []),
  ],
  refused: (error) => apiErrorMessage(error, "Failed to update project"),
});

export const reorderProject = defineWrite({
  request: ({ project, position }: ProjectInput & { position: string }) =>
    request(
      "PATCH /api/projects/:projectId/reorder",
      { projectId: project.id },
      { position },
      `Reorder project “${project.name}”`
    ),
  apply: (qc, { project, position }) =>
    changeRow(qc, projectCopies(project), project.id, { position }),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.project),
  stale: ({ project }, answer) =>
    answer === "refused" ? [queryKeys.workspaces.projects(project.workspaceId)] : [],
  refused: (error) => apiErrorMessage(error, "Failed to reorder project"),
});
