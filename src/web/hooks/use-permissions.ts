import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { effectiveProjectRole, isWorkspaceAdmin } from "@/shared/lib/roles";
import type { ProjectRole, WorkspaceRole } from "@/shared/types/roles";
import { parseProjectRole } from "@/shared/types/roles";
import { type LoadStatus, loadStatus } from "@/web/components/sync/use-online-only";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useSession } from "@/web/lib/auth/auth-client";
import { projectMembersQuery } from "@/web/lib/queries";

export const PROJECT_CREATION_DENIED_HINT =
  "Only workspace owners and admins can create projects in this workspace. Ask an admin to create one, or to enable project creation for members in workspace settings.";

export const NO_PROJECTS_FOR_MEMBER_DESCRIPTION =
  "No projects have been shared with you yet. A workspace admin can create one or add you to an existing project.";

export interface WorkspacePermissions {
  workspaceRole: WorkspaceRole | null;
  isWorkspaceOwner: boolean;
  isWorkspaceAdmin: boolean;
  canManageWorkspace: boolean;
  canDeleteWorkspace: boolean;
  canCreateProject: boolean;
  isResolved: boolean;
}

export type RosterStatus = LoadStatus;

export interface ProjectPermissions extends WorkspacePermissions {
  projectRole: ProjectRole | null;
  isProjectAdmin: boolean;
  canEditTasks: boolean;
  canEditColumns: boolean;
  canViewProject: boolean;
  rosterStatus: RosterStatus;
  retryRoster: () => void;
}

export function useWorkspacePermissions(): WorkspacePermissions {
  const { workspace, role } = useWorkspace();

  return useMemo(() => {
    const isAdmin = isWorkspaceAdmin(role);
    const isOwner = role === "owner";
    const isResolved = role !== undefined;

    return {
      workspaceRole: role ?? null,
      isWorkspaceOwner: isOwner,
      isWorkspaceAdmin: isAdmin,
      canManageWorkspace: isAdmin,
      canDeleteWorkspace: isOwner,
      canCreateProject: !isResolved || isAdmin || workspace.policy.allowMemberProjectCreation,
      isResolved,
    };
  }, [role, workspace.policy]);
}

function useProjectRoster(projectId: string | undefined) {
  const roster = useQuery({
    ...projectMembersQuery(projectId ?? ""),
    staleTime: 5 * 60_000,
    enabled: !!projectId,
  });
  const { data, errorUpdateCount, refetch } = roster;
  const retry = useCallback(() => void refetch(), [refetch]);

  return {
    members: data?.members,
    status: loadStatus(roster),
    hasFailed: errorUpdateCount > 0,
    retry,
  };
}

const canEdit = (role: ProjectRole | null) => role === "admin" || role === "member";

export function useProjectPermissions(projectId: string | undefined): ProjectPermissions {
  const { data: session } = useSession();
  const userId = session?.user.id;
  const workspacePermissions = useWorkspacePermissions();
  const roster = useProjectRoster(projectId);
  const { members, status: rosterStatus, hasFailed, retry: retryRoster } = roster;

  return useMemo(() => {
    const { workspaceRole, isResolved: workspaceRoleKnown } = workspacePermissions;
    const membership = members?.find((m) => m.userId === userId);
    const ownProjectRole = membership ? parseProjectRole(membership.role) : null;
    const access = effectiveProjectRole(workspaceRole, ownProjectRole);
    const projectRole = access?.role ?? null;
    const leftWorkspace = workspaceRoleKnown && workspaceRole === null;
    const rostersKnown = workspaceRoleKnown && !!userId && rosterStatus === "ready";
    const isResolved = access !== null || leftWorkspace || rostersKnown;

    return {
      ...workspacePermissions,
      projectRole,
      isProjectAdmin: projectRole === "admin",
      canEditTasks: isResolved
        ? canEdit(projectRole)
        : (rosterStatus === "loading" && !hasFailed) || canEdit(ownProjectRole),
      canEditColumns: projectRole === "admin",
      canViewProject: !isResolved || projectRole !== null,
      isResolved,
      rosterStatus,
      retryRoster,
    };
  }, [userId, workspacePermissions, members, rosterStatus, hasFailed, retryRoster]);
}
