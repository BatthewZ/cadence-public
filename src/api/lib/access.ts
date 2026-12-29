import type { Column, ColumnBaseConfig, SQL } from "drizzle-orm";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Context } from "hono";

import type { Database } from "../../db";
import { project, projectMember } from "../../db/schema/project";
import { comment, subtask, task, taskGroup } from "../../db/schema/task";
import { workspaceMember } from "../../db/schema/workspace";
import { effectiveProjectRole, isWorkspaceAdmin } from "../../shared/lib/roles";
import type { ProjectRole, WorkspaceRole } from "../../shared/types/roles";
import type { AppEnv, AppVariables } from "../env";

export type IdColumn = Column<ColumnBaseConfig<"string", string>>;

export type ProjectResource = "project" | "task" | "subtask" | "comment" | "taskGroup";

export interface ProjectAccess {
  role: ProjectRole;
  source: "workspace" | "project";
  project: { id: string; workspaceId: string };
}

export type AccessResult = { found: false } | { found: true; access: ProjectAccess | null };

function isOwningProject(db: Database, resource: ProjectResource, id: string): SQL {
  switch (resource) {
    case "project":
      return eq(project.id, id);
    case "task":
      return eq(
        project.id,
        db.select({ projectId: task.projectId }).from(task).where(eq(task.id, id))
      );
    case "subtask":
      return eq(
        project.id,
        db
          .select({ projectId: task.projectId })
          .from(subtask)
          .innerJoin(task, eq(task.id, subtask.taskId))
          .where(eq(subtask.id, id))
      );
    case "comment":
      return eq(
        project.id,
        db
          .select({ projectId: task.projectId })
          .from(comment)
          .innerJoin(task, eq(task.id, comment.taskId))
          .where(eq(comment.id, id))
      );
    case "taskGroup":
      return eq(
        project.id,
        db.select({ projectId: taskGroup.projectId }).from(taskGroup).where(eq(taskGroup.id, id))
      );
  }
}

export async function resolveAccess(
  db: Database,
  resource: ProjectResource,
  id: string,
  userId: string
): Promise<AccessResult> {
  const [row] = await db
    .select({
      id: project.id,
      workspaceId: project.workspaceId,
      workspaceRole: workspaceMember.role,
      projectRole: projectMember.role,
    })
    .from(project)
    .leftJoin(
      workspaceMember,
      and(eq(workspaceMember.workspaceId, project.workspaceId), eq(workspaceMember.userId, userId))
    )
    .leftJoin(
      projectMember,
      and(eq(projectMember.projectId, project.id), eq(projectMember.userId, userId))
    )
    .where(isOwningProject(db, resource, id))
    .limit(1);

  if (!row) return { found: false };

  const effective = effectiveProjectRole(row.workspaceRole, row.projectRole);
  return {
    found: true,
    access: effective && {
      ...effective,
      project: { id: row.id, workspaceId: row.workspaceId },
    },
  };
}

export async function canReach(
  db: Database,
  resource: ProjectResource,
  id: string,
  userId: string
): Promise<boolean> {
  const result = await resolveAccess(db, resource, id, userId);
  return result.found && result.access !== null;
}

export function memberProjectsFilter(
  db: Database,
  member: { userId: string; role: WorkspaceRole },
  projectIdColumn: IdColumn
): SQL | undefined {
  if (isWorkspaceAdmin(member.role)) return undefined;
  return inArray(
    projectIdColumn,
    db
      .select({ projectId: projectMember.projectId })
      .from(projectMember)
      .where(eq(projectMember.userId, member.userId))
  );
}

export function currentProjectAccess(c: Context<AppEnv>): ProjectAccess {
  const access = c.get("projectAccess");
  const project = c.get("currentProject");
  if (!access || !project) {
    throw new Error(
      "currentProjectAccess: no resolved project — mount requireAccess on this route"
    );
  }
  return { ...access, project };
}

export function currentWorkspaceMembership(
  c: Context<AppEnv>
): NonNullable<AppVariables["workspaceMembership"]> {
  const membership = c.get("workspaceMembership");
  if (!membership) {
    throw new Error(
      "currentWorkspaceMembership: no resolved membership — mount requireWorkspaceMember or requireWorkspaceRole on this route"
    );
  }
  return membership;
}

export function inIdList(column: IdColumn, ids: readonly string[]): SQL {
  return sql`${column} in (select value from json_each(${JSON.stringify(ids)}))`;
}
