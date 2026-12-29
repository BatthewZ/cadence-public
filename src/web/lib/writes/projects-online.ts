import type { QueryClient } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";
import { workspaceProjectsQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

import { listIn, removeRow, rowsIn } from "./cached-rows";
import type { ProjectInput } from "./projects";

export async function deleteProject(
  qc: QueryClient,
  { id, workspaceId }: ProjectInput["project"]
): Promise<void> {
  await api.delete(`/api/projects/${id}`);
  removeRow(qc, rowsIn(listIn(workspaceProjectsQuery(workspaceId).queryKey, "projects")), id);
  remoteRefreshFor(qc).refresh(
    queryKeys.workspaces.projects(workspaceId),
    queryKeys.workspaces.dashboard(workspaceId)
  );
}
