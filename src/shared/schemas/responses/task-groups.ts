import { z } from "@hono/zod-openapi";

import { isoTimestamp } from "./fields";

const taskGroupRowSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    name: z.string(),
    color: z.string().nullable().openapi({ description: "Hex color, e.g. `#ff5733`." }),
    isCompletionGroup: z.boolean().openapi({
      description: "Tasks moved into this group are completed; tasks moved out are reopened.",
    }),
    position: z.string().openapi({
      description: "Fractional index. Groups sort by it, compared as text.",
      example: "a0",
    }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("TaskGroup");

const taskGroupWithCountSchema = taskGroupRowSchema
  .extend({ taskCount: z.number().int().nonnegative() })
  .openapi("TaskGroupWithCount");

export const taskGroupSchema = taskGroupRowSchema.extend(
  taskGroupWithCountSchema.pick({ taskCount: true }).partial().shape
);

export const taskGroupResponseSchema = z
  .object({ taskGroup: taskGroupRowSchema })
  .openapi("TaskGroupResponse");

export const listTaskGroupsResponseSchema = z
  .object({ taskGroups: z.array(taskGroupWithCountSchema) })
  .openapi("ListTaskGroupsResponse");

export const listWorkspaceTaskGroupsResponseSchema = z
  .object({
    taskGroups: z.array(
      taskGroupRowSchema
        .omit({ createdAt: true, updatedAt: true })
        .extend({ projectName: z.string() })
        .openapi("WorkspaceTaskGroup")
    ),
  })
  .openapi("ListWorkspaceTaskGroupsResponse");
