import { useQuery } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";

export interface WorkspaceTaskGroup {
  id: string;
  name: string;
  color: string | null;
  isCompletionGroup: boolean;
  position: string;
  projectId: string;
  projectName: string;
}

export function useWorkspaceTaskGroups(
  workspaceId: string,
  projectIds: string[],
  options?: { enabled?: boolean }
) {
  const sortedIds = [...projectIds].sort();
  const hasProjects = sortedIds.length > 0;

  return useQuery({
    queryKey: queryKeys.workspaces.taskGroups(workspaceId, sortedIds),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ projectIds: sortedIds.join(",") });
      return api.get<{ taskGroups: WorkspaceTaskGroup[] }>(
        `/api/workspaces/${workspaceId}/task-groups?${params.toString()}`,
        { signal }
      );
    },
    enabled: hasProjects && options?.enabled !== false,
  });
}
