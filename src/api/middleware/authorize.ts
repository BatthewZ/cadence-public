import type { SQL } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";

import type { ApiToken } from "../../db/schema";
import { workspaceMember } from "../../db/schema/workspace";
import type { TokenScope } from "../../shared/constants/token-scopes";
import { isWorkspaceAdmin } from "../../shared/lib/roles";
import type { ProjectRole, WorkspaceRole } from "../../shared/types/roles";
import type { AppEnv, AppVariables } from "../env";
import type { IdColumn, ProjectAccess, ProjectResource } from "../lib/access";
import {
  currentWorkspaceMembership,
  inIdList,
  memberProjectsFilter,
  resolveAccess,
} from "../lib/access";
import { canAccessProject, hasScope, parseProjectIds } from "../lib/api-tokens";
import { errorResponse } from "../lib/error-response";
import { requireParam } from "../lib/params";
import { loadWorkspacePolicy } from "../lib/workspace-policy";

type WorkspaceMembership = NonNullable<AppVariables["workspaceMembership"]>;

const unauthorized = (c: Context<AppEnv>) => errorResponse(c, "Unauthorized", 401);
const forbidden = (c: Context<AppEnv>) => errorResponse(c, "Forbidden", 403);

export function tokenAllowsProject(
  token: ApiToken | null | undefined,
  project: ProjectAccess["project"]
): boolean {
  if (!token) return true;
  return token.workspaceId === project.workspaceId && canAccessProject(token, project.id);
}

export function enforceTokenProjectBinding(
  c: Context<AppEnv>,
  project: ProjectAccess["project"]
): Response | null {
  return tokenAllowsProject(c.get("apiToken"), project) ? null : forbidden(c);
}

export function tokenProjectAllowList(token: ApiToken | null | undefined): string[] | null {
  if (!token || token.projectScope === "all") return null;
  if (token.projectScope === "selected") return parseProjectIds(token.projectIds);
  return [];
}

export function tokenProjectScopeFilter(
  c: Context<AppEnv>,
  projectIdColumn: IdColumn
): SQL | undefined {
  const allowed = tokenProjectAllowList(c.get("apiToken"));
  return allowed === null ? undefined : inIdList(projectIdColumn, allowed);
}

export function tokenWorkspaceScopeFilter(
  c: Context<AppEnv>,
  workspaceIdColumn: IdColumn
): SQL | undefined {
  const token = c.get("apiToken");
  return token ? eq(workspaceIdColumn, token.workspaceId) : undefined;
}

export function visibleProjectsFilter(
  c: Context<AppEnv>,
  projectIdColumn: IdColumn
): SQL | undefined {
  const { role } = currentWorkspaceMembership(c);
  const member = { userId: c.get("user")!.id, role };
  return and(
    memberProjectsFilter(c.get("db"), member, projectIdColumn),
    tokenProjectScopeFilter(c, projectIdColumn)
  );
}

export function enforceTokenWorkspaceWideAccess(c: Context<AppEnv>): Response | null {
  return tokenProjectAllowList(c.get("apiToken")) === null ? null : forbidden(c);
}

async function resolveWorkspaceMembership(
  c: Context<AppEnv>,
  workspaceId: string,
  userId: string
): Promise<WorkspaceMembership | null> {
  const cached = c.get("workspaceMembership");
  if (cached?.workspaceId === workspaceId) return cached;

  const [membership] = await c
    .get("db")
    .select({
      id: workspaceMember.id,
      workspaceId: workspaceMember.workspaceId,
      role: workspaceMember.role,
    })
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)))
    .limit(1);
  if (!membership) return null;

  c.set("workspaceMembership", membership);
  return membership;
}

async function refuseWorkspace(
  c: Context<AppEnv>,
  roles: readonly WorkspaceRole[] | "any"
): Promise<Response | null> {
  const user = c.get("user");
  if (!user) return unauthorized(c);

  const workspaceId = requireParam(c, "workspaceId");
  const membership = await resolveWorkspaceMembership(c, workspaceId, user.id);
  if (!membership) return forbidden(c);
  if (roles !== "any" && !roles.includes(membership.role)) return forbidden(c);

  const token = c.get("apiToken");
  return token && token.workspaceId !== workspaceId ? forbidden(c) : null;
}

export function requireWorkspaceMember(): MiddlewareHandler<AppEnv> {
  return async function workspaceMemberGuard(c, next) {
    return (await refuseWorkspace(c, "any")) ?? next();
  };
}

export function requireWorkspaceRole(
  ...roles: [WorkspaceRole, ...WorkspaceRole[]]
): MiddlewareHandler<AppEnv> {
  return async function workspaceRoleGuard(c, next) {
    return (await refuseWorkspace(c, roles)) ?? next();
  };
}

export function requireAccess(
  resource: ProjectResource,
  ...roles: ProjectRole[]
): MiddlewareHandler<AppEnv> {
  return async function accessGuard(c, next) {
    const user = c.get("user");
    if (!user) return unauthorized(c);

    const id = requireParam(c, `${resource}Id`);
    const result = await resolveAccess(c.get("db"), resource, id, user.id);
    if (!result.found) return errorResponse(c, "Not found", 404);
    if (!result.access) return forbidden(c);

    const { project, ...access } = result.access;
    if (roles.length > 0 && !roles.includes(access.role)) return forbidden(c);
    if (!tokenAllowsProject(c.get("apiToken"), project)) return forbidden(c);

    c.set("projectAccess", access);
    c.set("currentProject", project);
    return next();
  };
}

export function requireProjectCreation(): MiddlewareHandler<AppEnv> {
  return async function projectCreationGuard(c, next) {
    const user = c.get("user");
    if (!user) return unauthorized(c);

    const workspaceId = c.req.param("workspaceId") ?? c.get("currentProject")?.workspaceId;
    if (!workspaceId) {
      throw new Error(
        "requireProjectCreation: no workspaceId parameter and no resolved project on the request — mount it after a project-access guard, or on a route with a :workspaceId parameter"
      );
    }

    const membership = await resolveWorkspaceMembership(c, workspaceId, user.id);
    if (!membership) return forbidden(c);
    if (isWorkspaceAdmin(membership.role)) return next();

    const policy = await loadWorkspacePolicy(c.get("db"), workspaceId);
    if (!policy.allowMemberProjectCreation) {
      return errorResponse(
        c,
        "Only workspace owners and admins can create projects in this workspace",
        403
      );
    }
    return next();
  };
}

export function rejectPatAuth(
  message = "API tokens cannot manage other tokens"
): MiddlewareHandler<AppEnv> {
  return async function patLockoutGuard(c, next) {
    return c.get("apiToken") ? errorResponse(c, message, 403) : next();
  };
}

type ResourceWith<Action extends string> = {
  [Scope in TokenScope]: Scope extends `${infer Resource}:${Action}` ? Resource : never;
}[TokenScope];

export type WriteScopeOptions =
  | { resource: ResourceWith<"write">; allowDelete?: false }
  | { resource: ResourceWith<"delete">; allowDelete: true };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function refuseWithoutScope(c: Context<AppEnv>, scope: TokenScope): Response | null {
  const token = c.get("apiToken");
  if (!token || hasScope(token, scope)) return null;
  return errorResponse(c, `Insufficient scope: requires ${scope}`, 403);
}

export function requireTokenScope(scope: TokenScope): MiddlewareHandler<AppEnv> {
  return async function tokenScopeGuard(c, next) {
    return refuseWithoutScope(c, scope) ?? next();
  };
}

export function requireWriteScopeForResource(opts: WriteScopeOptions): MiddlewareHandler<AppEnv> {
  return async function writeScopeGuard(c, next) {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const scope: TokenScope =
      opts.allowDelete && c.req.method === "DELETE"
        ? `${opts.resource}:delete`
        : `${opts.resource}:write`;
    return refuseWithoutScope(c, scope) ?? next();
  };
}

export function requireReadScopeForResource(
  resource: ResourceWith<"read">
): MiddlewareHandler<AppEnv> {
  return async function readScopeGuard(c, next) {
    if (!SAFE_METHODS.has(c.req.method)) return next();
    return refuseWithoutScope(c, `${resource}:read`) ?? next();
  };
}
