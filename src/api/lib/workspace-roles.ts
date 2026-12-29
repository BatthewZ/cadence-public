import type { WorkspaceRole } from "../../shared/types/roles";

const WORKSPACE_ROLE_RANK: Record<WorkspaceRole, number> = {
  owner: 3,
  admin: 2,
  member: 1,
};

export function outranks(
  actor: { role: WorkspaceRole } | undefined,
  target: { role: WorkspaceRole }
): boolean {
  if (!actor) return false;
  return WORKSPACE_ROLE_RANK[actor.role] > WORKSPACE_ROLE_RANK[target.role];
}

const ADMIN_GRANT_MIN_RANK = WORKSPACE_ROLE_RANK.owner;

export function mayGrantAdmin(actor: { role: WorkspaceRole } | undefined): boolean {
  if (!actor) return false;
  return WORKSPACE_ROLE_RANK[actor.role] >= ADMIN_GRANT_MIN_RANK;
}
