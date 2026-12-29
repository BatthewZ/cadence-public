import type { ProjectRole, WorkspaceRole } from "../types/roles";

export function isWorkspaceAdmin(role: WorkspaceRole | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function effectiveProjectRole(
  workspaceRole: WorkspaceRole | null,
  projectRole: ProjectRole | null
): { role: ProjectRole; source: "workspace" | "project" } | null {
  if (isWorkspaceAdmin(workspaceRole)) return { role: "admin", source: "workspace" };
  if (workspaceRole && projectRole) return { role: projectRole, source: "project" };
  return null;
}
