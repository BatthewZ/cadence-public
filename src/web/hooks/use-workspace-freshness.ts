import { queryKeys } from "@/web/lib/query-keys";
import { useFreshnessPoll } from "@/web/lib/remote-refresh-poll";

const WORKSPACE_POLL_MS = 3000;

export function useWorkspaceFreshness(workspaceId: string, multiUser = true): void {
  useFreshnessPoll({
    queryKey: queryKeys.freshness.workspace(workspaceId),
    path: `/api/workspaces/${workspaceId}/freshness`,
    intervalMs: WORKSPACE_POLL_MS,
    enabled: workspaceId.length > 0 && multiUser,
    watch: [
      {
        timestamp: "workspace",
        reload: [
          queryKeys.workspaces.detail(workspaceId),
          queryKeys.workspaces.members(workspaceId),
        ],
      },
      {
        timestamp: "projects",
        count: "projectCount",
        reload: [queryKeys.workspaces.projects(workspaceId)],
      },
      {
        timestamp: "tasks",
        count: "taskCount",
        reload: [
          queryKeys.workspaces.dashboard(workspaceId),
          queryKeys.workspaces.dashboardMyTasksPrefix(workspaceId),
          queryKeys.workspaces.dashboardUpcoming(workspaceId),
          queryKeys.tasks.all,
        ],
      },
    ],
  });
}
