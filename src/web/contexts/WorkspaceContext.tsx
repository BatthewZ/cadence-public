import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useParams } from "react-router-dom";

import type { ProjectStatus, WorkspaceRole } from "@/shared/types/roles";
import { parseWorkspaceRole } from "@/shared/types/roles";
import type { WorkspacePolicy } from "@/shared/types/workspace-policy";
import { type LoadStatus, loadStatus } from "@/web/components/sync/use-online-only";
import { useSession } from "@/web/lib/auth/auth-client";
import {
  workspaceMembersQuery,
  workspaceProjectsQuery,
  workspaceQuery,
  workspacesQuery,
} from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description?: string;
  ownerId: string;
  theme?: string | null;
  role?: WorkspaceRole;
  memberCount?: number;
  members?: WorkspaceMember[];
}

export interface WorkspaceDetail extends Workspace {
  policy: WorkspacePolicy;
}

export interface WorkspacesResponse {
  workspaces: Workspace[];
}

export interface WorkspaceMember {
  id: string;
  userId: string;
  role: string;
  joinedAt?: string;
  user: {
    id: string;
    name: string;
    email: string;
    image?: string;
  };
}

export interface WorkspaceProject {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  theme?: string | null;
  icon: string | null;
  coverImageKey?: string | null;
  coverImagePosition?: number | null;
  position?: string | null;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
  taskGroupCount: number;
}

export interface WorkspaceContextValue {
  workspace: WorkspaceDetail;
  role: WorkspaceRole | null | undefined;
  members: WorkspaceMember[];
  membersStatus: LoadStatus;
  retryMembers: () => void;
  projects: WorkspaceProject[];
  projectsStatus: LoadStatus;
  retryProjects: () => void;
  refetchProjects: () => Promise<void>;
  refetch: () => void;
  error: string | null;
}

export function findWorkspaceBySlug(workspaces: Workspace[], slug: string): Workspace | undefined {
  const matches = workspaces.filter((w) => w.slug === slug);
  if (matches.length <= 1) return matches[0];
  return matches.find((w) => w.role === "owner") ?? matches[0];
}

interface ListedWorkspace {
  id: string;
  role: WorkspaceRole | undefined;
  updatedAt: number;
}

function useListedWorkspace(): ListedWorkspace | null {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const { data, dataUpdatedAt } = useQuery({
    ...workspacesQuery(),
    staleTime: 5 * 60_000,
    enabled: !!workspaceSlug,
  });
  if (!workspaceSlug || !data) return null;
  const listed = findWorkspaceBySlug(data.workspaces, workspaceSlug);
  return listed ? { id: listed.id, role: listed.role, updatedAt: dataUpdatedAt } : null;
}

interface MemberList {
  members: WorkspaceMember[];
  updatedAt: number;
}

function newestKnownRole(
  listed: ListedWorkspace,
  memberList: MemberList | null,
  userId: string | undefined
): WorkspaceRole | null | undefined {
  const memberListIsNewer = memberList !== null && memberList.updatedAt > listed.updatedAt;
  if (!userId || !memberList || (listed.role && !memberListIsNewer)) return listed.role;
  const own = memberList.members.find((m) => m.userId === userId);
  return own ? parseWorkspaceRole(own.role) : null;
}

function useWorkspaceQueries(workspaceId: string | null) {
  const qc = useQueryClient();
  const enabled = !!workspaceId;
  const id = workspaceId ?? "";

  const { data: workspaceData } = useQuery({
    ...workspaceQuery(id),
    staleTime: 5 * 60_000,
    enabled,
  });

  const membersList = useQuery({
    ...workspaceMembersQuery(id),
    staleTime: 5 * 60_000,
    enabled,
  });

  const projectsList = useQuery({
    ...workspaceProjectsQuery(id),
    staleTime: 5 * 60_000,
    enabled,
    retryOnMount: false,
  });

  const { data: membersData, refetch: refetchMembersList } = membersList;
  const { data: projectsData, refetch: refetchProjectsList } = projectsList;
  const retryMembers = useCallback(() => void refetchMembersList(), [refetchMembersList]);
  const retryProjects = useCallback(() => void refetchProjectsList(), [refetchProjectsList]);

  const refetch = useCallback(() => {
    if (workspaceId) {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.detail(workspaceId) });
    }
  }, [qc, workspaceId]);

  const refetchProjects = useCallback(async () => {
    if (workspaceId) {
      await qc.invalidateQueries({ queryKey: queryKeys.workspaces.projects(workspaceId) });
    }
  }, [qc, workspaceId]);

  return {
    workspace: workspaceData?.workspace ?? null,
    memberList: membersData
      ? { members: membersData.members, updatedAt: membersList.dataUpdatedAt }
      : null,
    membersStatus: loadStatus(membersList),
    retryMembers,
    projects: projectsData?.projects ?? [],
    projectsStatus: loadStatus(projectsList),
    retryProjects,
    refetchProjects,
    refetch,
    error: membersList.error?.message ?? projectsList.error?.message ?? null,
  };
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useOptionalWorkspace();
  if (!ctx) {
    throw new Error(
      "useWorkspace must be used within a workspace route with WorkspaceGuard mounted above"
    );
  }
  return ctx;
}

export function useOptionalWorkspace(): WorkspaceContextValue | null {
  const { data: session } = useSession();
  const listed = useListedWorkspace();
  const result = useWorkspaceQueries(listed?.id ?? null);

  if (!listed || !result.workspace) return null;

  return {
    workspace: result.workspace,
    role: newestKnownRole(listed, result.memberList, session?.user.id),
    members: result.memberList?.members ?? [],
    membersStatus: result.membersStatus,
    retryMembers: result.retryMembers,
    projects: result.projects,
    projectsStatus: result.projectsStatus,
    retryProjects: result.retryProjects,
    refetchProjects: result.refetchProjects,
    refetch: result.refetch,
    error: result.error,
  };
}
