import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect } from "react";

import type { StoredUnsplashCoverPayload } from "@/shared/schemas/unsplash";
import type { ProjectMember, Task, TaskGroup } from "@/shared/types/api";
import type { ProjectStatus } from "@/shared/types/roles";
import { Center } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import { isUnavailableOffline } from "@/web/components/sync/use-online-only";
import { Spinner, Text } from "@/web/components/ui";
import { useProjectFreshness } from "@/web/hooks/use-project-freshness";
import {
  projectMembersQuery,
  projectQuery,
  projectTaskGroupsQuery,
  projectTasksQuery,
  workspaceMembersQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  workspaceId: string;
  theme?: string | null;
  icon?: string | null;
  coverImageKey?: string | null;
  coverUnsplash?: StoredUnsplashCoverPayload | null;
  coverImagePosition?: number | null;
  budget?: number | null;
  autoAssignCreator?: boolean;
  members?: ProjectMember[];
  taskGroups?: TaskGroup[];
}

export interface ProjectContextValue {
  project: Project;
  members: ProjectMember[];
  taskGroups: TaskGroup[];
  tasks: Task[];
  tasksError: Error | null;
  taskGroupsError: Error | null;
  refetchTasks: () => void;
  refetchTaskGroups: () => void;
  refetch: () => void;
}

const hmrHot = (import.meta as unknown as Record<string, unknown>).hot as
  { data: Record<string, unknown> } | undefined;

const ProjectContext: React.Context<ProjectContextValue | null> =
  (hmrHot?.data?.ProjectContext as React.Context<ProjectContextValue | null>) ??
  createContext<ProjectContextValue | null>(null);

if (hmrHot?.data) {
  hmrHot.data.ProjectContext = ProjectContext;
}

const NO_MEMBERS: ProjectMember[] = [];

interface ProjectProviderProps {
  projectId: string;
  children: ReactNode;
}

export function ProjectProvider({ projectId, children }: ProjectProviderProps) {
  const qc = useQueryClient();

  const workspaces = qc.getQueryData(workspacesQuery().queryKey);
  const projectDetail = qc.getQueryData(projectQuery(projectId).queryKey);
  const wsId = projectDetail?.project.workspaceId ?? "";
  const wsMembers = qc.getQueryData(workspaceMembersQuery(wsId).queryKey);
  const memberCount =
    wsMembers?.members.length ??
    workspaces?.workspaces.find((w) => w.id === wsId)?.memberCount ??
    0;
  const isMultiUser = memberCount > 1;

  useProjectFreshness(projectId, isMultiUser);

  const projectResult = useQuery({ ...projectQuery(projectId), staleTime: 5 * 60_000 });
  const { data: projectData, error: projectError, isLoading: projectLoading } = projectResult;

  const { data: membersData, error: membersError } = useQuery({
    ...projectMembersQuery(projectId),
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (membersError) console.error("Failed to load project members:", membersError);
  }, [membersError]);

  const { data: taskGroupsData, error: taskGroupsError } = useQuery(
    projectTaskGroupsQuery(projectId)
  );

  const { data: tasksData, error: tasksError } = useQuery(projectTasksQuery(projectId));

  const refetchTasks = useCallback(() => {
    void qc.invalidateQueries({ queryKey: queryKeys.projects.tasks(projectId) });
  }, [qc, projectId]);

  const refetchTaskGroups = useCallback(() => {
    void qc.invalidateQueries({ queryKey: queryKeys.projects.taskGroups(projectId) });
  }, [qc, projectId]);

  const refetch = useCallback(() => {
    void qc.invalidateQueries({ queryKey: queryKeys.projects.detail(projectId) });
  }, [qc, projectId]);

  const project = projectData?.project;

  if (isUnavailableOffline(projectResult)) {
    return <OfflineUnavailable what="This project" />;
  }

  if (projectLoading) {
    return (
      <Center className="min-h-screen">
        <Spinner size="lg" />
      </Center>
    );
  }

  if (projectError || !project) {
    return (
      <Center className="min-h-screen">
        <Text variant="body-1" color="muted">
          {projectError?.message ?? "Failed to load project"}
        </Text>
      </Center>
    );
  }

  return (
    <ProjectContext.Provider
      value={{
        project,
        members: membersData?.members ?? NO_MEMBERS,
        taskGroups: taskGroupsData?.taskGroups ?? [],
        tasks: tasksData?.tasks ?? [],
        tasksError,
        taskGroupsError,
        refetchTasks,
        refetchTaskGroups,
        refetch,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) {
    throw new Error("useProject must be used within a ProjectProvider");
  }
  return ctx;
}
