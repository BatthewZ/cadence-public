import { count, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { project } from "../../../db/schema/project";
import { task, taskGroup } from "../../../db/schema/task";
import type { AppEnv } from "../../env";
import { requireParam } from "../../lib/params";

export async function getProjectFreshness(c: Context<AppEnv>) {
  const projectId = requireParam(c, "projectId");

  const cacheKey = new Request(`https://cadence-cache/projects/${projectId}/freshness`);
  const cache = (caches as unknown as Record<string, Cache>)["default"] as Cache | undefined;
  try {
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }
  } catch {
    // caches.default is missing in local development.
  }

  const db = c.get("db");

  const [projectResult, tasksResult, taskGroupsResult] = await db.batch([
    db
      .select({ updatedAt: project.updatedAt })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
    db
      .select({ max: sql<number>`MAX(${task.updatedAt})`, count: count() })
      .from(task)
      .where(eq(task.projectId, projectId)),
    db
      .select({ max: sql<number>`MAX(${taskGroup.updatedAt})`, count: count() })
      .from(taskGroup)
      .where(eq(taskGroup.projectId, projectId)),
  ] as const);

  const freshness = {
    project: projectResult[0]?.updatedAt?.getTime() ?? null,
    tasks: tasksResult[0]?.max ?? null,
    taskGroups: taskGroupsResult[0]?.max ?? null,
    taskCount: tasksResult[0]?.count ?? 0,
    taskGroupCount: taskGroupsResult[0]?.count ?? 0,
  };

  const body = JSON.stringify({ freshness });
  const response = new Response(body, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, s-maxage=2",
    },
  });

  if (cache) {
    c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}
