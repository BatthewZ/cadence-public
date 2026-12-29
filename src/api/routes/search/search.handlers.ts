import { and, desc, eq, like, or } from "drizzle-orm";
import type { Context } from "hono";

import { project } from "../../../db/schema/project";
import { task } from "../../../db/schema/task";
import { searchQuerySchema } from "../../../shared/schemas/search";
import type { AppEnv } from "../../env";
import { requireParam } from "../../lib/params";
import { validQuery } from "../../lib/validated";
import { visibleProjectsFilter } from "../../middleware/authorize";

function escapeLike(str: string): string {
  return str.replace(/[%_\\]/g, "\\$&");
}

export async function workspaceSearch(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const { q, limit } = validQuery(c, searchQuerySchema);

  const pattern = `%${escapeLike(q)}%`;
  const visible = and(eq(project.workspaceId, workspaceId), visibleProjectsFilter(c, project.id));

  const [projects, tasks] = await Promise.all([
    db
      .select({
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
        icon: project.icon,
      })
      .from(project)
      .where(and(visible, or(like(project.name, pattern), like(project.description, pattern))))
      .orderBy(desc(project.updatedAt), project.id)
      .limit(limit),
    db
      .select({
        id: task.id,
        title: task.title,
        priority: task.priority,
        completed: task.completed,
        projectId: task.projectId,
        projectName: project.name,
        projectIcon: project.icon,
      })
      .from(task)
      .innerJoin(project, eq(task.projectId, project.id))
      .where(and(visible, or(like(task.title, pattern), like(task.description, pattern))))
      .orderBy(desc(task.updatedAt), task.id)
      .limit(limit),
  ]);

  return c.json({ projects, tasks });
}
