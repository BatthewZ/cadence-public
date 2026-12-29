import { z } from "@hono/zod-openapi";

import { PROJECT_STATUSES, TASK_PRIORITIES } from "../../types/roles";

export const searchResponseSchema = z
  .object({
    projects: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        description: z.string().nullable(),
        status: z.enum(PROJECT_STATUSES),
        icon: z.string().nullable(),
      })
    ),
    tasks: z.array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        priority: z.enum(TASK_PRIORITIES),
        completed: z.boolean(),
        projectId: z.uuid(),
        projectName: z.string(),
        projectIcon: z.string().nullable(),
      })
    ),
  })
  .openapi("SearchResponse");
