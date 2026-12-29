import { useQuery } from "@tanstack/react-query";

import { workspaceProjectsQuery } from "@/web/lib/queries";

export function useWorkspaceProjects(workspaceId: string, options?: { enabled?: boolean }) {
  return useQuery({
    ...workspaceProjectsQuery(workspaceId),
    enabled: options?.enabled,
  });
}
