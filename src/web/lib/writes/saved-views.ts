import type { QueryKey } from "@tanstack/react-query";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import type { SavedView } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { savedViewsQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { addRow, type CachedRows, changeRow, listIn, removeRow, rowsIn } from "./cached-rows";
import { defineWrite } from "./define-write";
import { request } from "./endpoints";

const viewList = (projectId: string): CachedRows<SavedView> =>
  rowsIn(listIn(savedViewsQuery(projectId).queryKey, "views"));

export type NewSavedViewInput = Pick<
  SavedView,
  "projectId" | "creatorId" | "id" | "name" | "state"
>;

export const createSavedView = defineWrite({
  request: ({ projectId, id, name, state }: NewSavedViewInput) =>
    request(
      "POST /api/projects/:projectId/views",
      { projectId },
      { id, name, state },
      `Save view “${name}”`
    ),
  apply: (qc, input) => {
    const { projectId } = input;
    const last = qc.getQueryData(savedViewsQuery(projectId).queryKey)?.views.at(-1);
    const now = new Date().toISOString();
    return addRow(qc, viewList(projectId), {
      ...input,
      position: generateKeyBetween(last?.position ?? null, null),
      createdAt: now,
      updatedAt: now,
    });
  },
  settle: (_qc, { reply, applied }) => applied.confirm(reply.view),
  stale: ({ projectId }): QueryKey[] => [queryKeys.projects.savedViews(projectId)],
  refused: (error) => apiErrorMessage(error, "Failed to save view."),
});

export interface SavedViewInput {
  view: Pick<SavedView, "id" | "projectId" | "name">;
}

const staleAfterViewWrite = ({ view }: SavedViewInput): QueryKey[] => [
  queryKeys.projects.savedViews(view.projectId),
];

export type SavedViewEdit = Partial<Pick<SavedView, "name" | "state">>;

export const editSavedView = defineWrite({
  request: ({ view, fields }: SavedViewInput & { fields: SavedViewEdit }) =>
    request(
      "PATCH /api/projects/:projectId/views/:viewId",
      { projectId: view.projectId, viewId: view.id },
      fields,
      fields.name ? `Rename view to “${fields.name}”` : `Update view “${view.name}”`
    ),
  apply: (qc, { view, fields }) => changeRow(qc, viewList(view.projectId), view.id, fields),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.view),
  stale: staleAfterViewWrite,
  refused: (error) => apiErrorMessage(error, "Failed to update view."),
});

export const deleteSavedView = defineWrite({
  request: ({ view }: SavedViewInput) =>
    request(
      "DELETE /api/projects/:projectId/views/:viewId",
      { projectId: view.projectId, viewId: view.id },
      undefined,
      `Delete view “${view.name}”`
    ),
  apply: (qc, { view }) => removeRow(qc, viewList(view.projectId), view.id),
  settle: () => {},
  stale: staleAfterViewWrite,
  refused: (error) => apiErrorMessage(error, "Failed to delete view."),
});
