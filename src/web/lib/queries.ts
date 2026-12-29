import { type QueryKey, queryOptions } from "@tanstack/react-query";

import type {
  LabelWithCount,
  ProjectMember,
  SavedView,
  Task,
  TaskDetail,
  TaskGroup,
} from "@/shared/types/api";
import type { Invitation } from "@/shared/types/invitations";
import type { Project } from "@/web/contexts/ProjectContext";
import type {
  WorkspaceDetail,
  WorkspaceMember,
  WorkspaceProject,
  WorkspacesResponse,
} from "@/web/contexts/WorkspaceContext";
import { api, type ApiOptions, POLL_TIME_LIMIT_MS } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";

export type SharedQuery<T> = ReturnType<typeof sharedQuery<T>>;

function sharedQuery<T>(queryKey: QueryKey, path: string, options: ApiOptions = {}) {
  return {
    ...queryOptions({
      queryKey,
      queryFn: ({ signal }) => api.get<T>(path, { signal, ...options }),
    }),
    path,
  };
}

export const workspacesQuery = () =>
  sharedQuery<WorkspacesResponse>(queryKeys.workspaces.all, "/api/workspaces");

export const workspaceQuery = (id: string) =>
  sharedQuery<{ workspace: WorkspaceDetail }>(
    queryKeys.workspaces.detail(id),
    `/api/workspaces/${id}`
  );

export const workspaceMembersQuery = (id: string) =>
  sharedQuery<{ members: WorkspaceMember[] }>(
    queryKeys.workspaces.members(id),
    `/api/workspaces/${id}/members`
  );

export const workspaceProjectsQuery = (id: string) =>
  sharedQuery<{ projects: WorkspaceProject[] }>(
    queryKeys.workspaces.projects(id),
    `/api/workspaces/${id}/projects`
  );

export const projectQuery = (id: string) =>
  sharedQuery<{ project: Project }>(queryKeys.projects.detail(id), `/api/projects/${id}`);

export const projectMembersQuery = (id: string) =>
  sharedQuery<{ members: ProjectMember[] }>(
    queryKeys.projects.members(id),
    `/api/projects/${id}/members`
  );

export const projectTaskGroupsQuery = (id: string) =>
  sharedQuery<{ taskGroups: TaskGroup[] }>(
    queryKeys.projects.taskGroups(id),
    `/api/projects/${id}/task-groups`
  );

export const projectTasksQuery = (id: string) =>
  sharedQuery<{ tasks: Task[] }>(queryKeys.projects.tasks(id), `/api/projects/${id}/tasks`);

export const projectLabelsQuery = (id: string) =>
  sharedQuery<{ labels: LabelWithCount[] }>(
    queryKeys.projects.labels(id),
    `/api/projects/${id}/labels`
  );

export const savedViewsQuery = (projectId: string) =>
  sharedQuery<{ views: SavedView[] }>(
    queryKeys.projects.savedViews(projectId),
    `/api/projects/${projectId}/views`
  );

export const taskQuery = (id: string) =>
  sharedQuery<{ task: TaskDetail }>(queryKeys.tasks.detail(id), `/api/tasks/${id}`);

export const unreadCountQuery = () =>
  sharedQuery<{ count: number }>(
    queryKeys.notifications.unreadCount,
    "/api/notifications/unread-count",
    { timeLimitMs: POLL_TIME_LIMIT_MS }
  );

export const pendingInvitationsQuery = () =>
  sharedQuery<{ invitations: Invitation[] }>(
    queryKeys.invitations.pending,
    "/api/invitations/pending"
  );

export const tosStatusQuery = () =>
  sharedQuery<{ accepted: boolean; currentVersion: string }>(
    queryKeys.legal.tosStatus,
    "/api/legal/tos-status"
  );
