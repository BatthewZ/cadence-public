import { useQuery } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";

export interface WorkspaceLabel {
  name: string;
  color: string;
}

export function useWorkspaceLabels(workspaceId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.workspaces.labels(workspaceId),
    queryFn: ({ signal }) =>
      api.get<{ labels: WorkspaceLabel[] }>(`/api/workspaces/${workspaceId}/labels`, { signal }),
    enabled: Boolean(workspaceId) && options?.enabled !== false,
  });
}
