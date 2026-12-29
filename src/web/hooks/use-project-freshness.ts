import { queryKeys } from "@/web/lib/query-keys";
import { useFreshnessPoll } from "@/web/lib/remote-refresh-poll";

const PROJECT_POLL_MS = 1500;

export function useProjectFreshness(projectId: string, multiUser = true): void {
  useFreshnessPoll({
    queryKey: queryKeys.freshness.project(projectId),
    path: `/api/projects/${projectId}/freshness`,
    intervalMs: PROJECT_POLL_MS,
    enabled: projectId.length > 0 && multiUser,
    watch: [
      {
        timestamp: "project",
        reload: [
          queryKeys.projects.detail(projectId),
          queryKeys.projects.members(projectId),
          queryKeys.projects.labels(projectId),
        ],
      },
      {
        timestamp: "tasks",
        count: "taskCount",
        reload: [queryKeys.projects.tasks(projectId), queryKeys.tasks.all],
      },
      {
        timestamp: "taskGroups",
        count: "taskGroupCount",
        reload: [queryKeys.projects.taskGroups(projectId)],
      },
    ],
  });
}
