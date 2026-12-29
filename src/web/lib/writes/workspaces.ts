import { apiErrorMessage } from "@/web/lib/api/client";
import { workspaceQuery, workspacesQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { changeRow, detailIn, listIn, rowsIn } from "./cached-rows";
import { defineWrite } from "./define-write";
import { type BodyOf, type ReplyOf, request } from "./endpoints";

export type WorkspaceEdit = Omit<BodyOf<"PATCH /api/workspaces/:workspaceId">, "policy">;

export interface EditWorkspaceInput {
  workspaceId: string;
  fields: WorkspaceEdit;
}

type WorkspaceRow = Omit<ReplyOf<"PATCH /api/workspaces/:workspaceId">["workspace"], "policy">;

export const editWorkspace = defineWrite({
  request: ({ workspaceId, fields }: EditWorkspaceInput) =>
    request(
      "PATCH /api/workspaces/:workspaceId",
      { workspaceId },
      fields,
      "name" in fields ? "Update workspace settings" : "Change workspace theme"
    ),
  apply: (qc, { workspaceId, fields }) =>
    changeRow(
      qc,
      rowsIn<WorkspaceRow>(
        detailIn(workspaceQuery(workspaceId).queryKey, "workspace"),
        listIn(workspacesQuery().queryKey, "workspaces")
      ),
      workspaceId,
      fields
    ),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.workspace),
  stale: (_input, answer) => (answer === "refused" ? [queryKeys.workspaces.all] : []),
  refused: (error) => apiErrorMessage(error, "Failed to update workspace"),
});
