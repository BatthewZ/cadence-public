import { z } from "@hono/zod-openapi";

import { OVERDUE_LIST_LIMIT } from "../../constants/dashboard";
import type { TimeBucket } from "../../lib/time-bucket";
import { PROJECT_STATUSES, TASK_PRIORITIES } from "../../types/roles";
import { isoTimestamp } from "./fields";
import { activityChangeFields } from "./tasks";

const tally = z.number().int().nonnegative();

const personName = z.string().openapi({ example: "Alice Smith" });

const cents = z.number().int().openapi({ description: "In cents", example: 15000 });

const dueDate = isoTimestamp.openapi({
  description: "The due day, as midnight UTC",
  example: "2025-01-15T00:00:00.000Z",
});

const taskCountsSchema = z
  .object({ activeCount: tally, completedCount: tally, totalCount: tally })
  .openapi("TaskCounts", { example: { activeCount: 5, completedCount: 12, totalCount: 17 } });

const priorityBreakdownSchema = z
  .array(z.object({ priority: z.enum(TASK_PRIORITIES), count: tally }))
  .openapi({
    description: "Incomplete tasks by priority. A priority with no such task is left out.",
  });

const costAggregationSchema = z
  .object({
    totalCost: cents,
    completedCost: cents,
    activeCost: cents,
    tasksWithCost: tally,
  })
  .openapi("CostAggregation", {
    description:
      "Task costs added up. All zeros when no task has a cost, or if the totals couldn't be read.",
    example: { totalCost: 30000, completedCost: 10000, activeCost: 20000, tasksWithCost: 3 },
  });

const assigneeFields = {
  assigneeName: z.string().nullable(),
  assigneeImage: z.string().nullable(),
};

const overdueTaskFields = {
  id: z.uuid(),
  title: z.string(),
  priority: z.enum(TASK_PRIORITIES),
  dueDate,
};

const OLDEST_OVERDUE = `Incomplete tasks due before today (UTC), the longest overdue first. At most ${OVERDUE_LIST_LIMIT}.`;

export const workspaceDashboardResponseSchema = z
  .object({
    projects: z
      .array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          status: z.enum(PROJECT_STATUSES),
          taskCounts: z
            .object({ active: tally, completed: tally, total: tally })
            .openapi({ example: { active: 5, completed: 12, total: 17 } }),
          memberCount: tally.openapi({
            description:
              "People added to the project. Workspace owners and admins who weren't added aren't counted.",
          }),
        })
      )
      .openapi({ description: "Every project the caller can see, whatever its status." }),
    taskCounts: taskCountsSchema,
    priorityBreakdown: priorityBreakdownSchema,
    tasksPerMember: z
      .array(
        z.object({
          id: z.string(),
          name: personName,
          image: z.string().nullable(),
          count: tally,
        })
      )
      .openapi({ description: "Incomplete tasks per assignee." }),
    overdueTasks: z
      .array(
        z.object({
          ...overdueTaskFields,
          projectId: z.uuid(),
          projectName: z.string(),
          ...assigneeFields,
        })
      )
      .openapi({ description: OLDEST_OVERDUE }),
    costAggregation: costAggregationSchema,
    archivedSummary: z
      .array(
        z.object({
          status: z.enum(PROJECT_STATUSES).exclude(["active"]),
          projectCount: tally,
          totalTasks: tally,
          completedTasks: tally,
        })
      )
      .openapi({
        description:
          "Totals for the projects that aren't active, one entry per status. Empty when there are none.",
      }),
  })
  .openapi("WorkspaceDashboardResponse");

export const projectDashboardResponseSchema = z
  .object({
    taskCounts: taskCountsSchema,
    tasksByGroup: z
      .array(z.object({ taskGroupId: z.uuid(), taskGroupName: z.string(), count: tally }))
      .openapi({
        description: "All tasks per column, completed ones too. Empty columns are left out.",
      }),
    tasksPerMember: z
      .array(z.object({ id: z.string(), name: personName, count: tally }))
      .openapi({ description: "All tasks per assignee, completed ones too." }),
    upcomingTasks: z
      .array(
        z.object({
          id: z.uuid(),
          title: z.string(),
          completed: z.boolean(),
          priority: z.enum(TASK_PRIORITIES),
          dueDate,
          assigneeId: z.string().nullable(),
          taskGroupId: z.uuid(),
          taskGroupName: z.string(),
        })
      )
      .openapi({ description: "Incomplete tasks due from today (UTC) on, the soonest first." }),
    overdueTasks: z
      .array(
        z.object({
          ...overdueTaskFields,
          assigneeId: z.string().nullable(),
          ...assigneeFields,
          taskGroupName: z.string(),
        })
      )
      .openapi({ description: OLDEST_OVERDUE }),
    priorityBreakdown: priorityBreakdownSchema,
    costAggregation: costAggregationSchema,
    budget: cents.nullable().openapi({
      description:
        "The project's budget in cents. Null when none is set, or if it couldn't be read. `GET /projects/{projectId}` tells which.",
    }),
    costPerMember: z
      .array(z.object({ id: z.string(), name: personName, totalCost: cents }))
      .openapi({
        description:
          "Costs of the tasks assigned to each person, completed ones too. Empty when no assigned task has a cost, or if the costs couldn't be read.",
      }),
  })
  .openapi("ProjectDashboardResponse");

const datedCursor = z.string().nullable().openapi({
  description:
    "Pass it as `cursor` to get the next page. Null when this page wasn't full, so there is nothing after it.",
  example: "2025-01-15T10:30:00.000Z|770e8400-e29b-41d4-a716-446655440000",
});

const listedTaskFields = {
  id: z.uuid(),
  title: z.string(),
  completed: z.boolean(),
  priority: z.enum(TASK_PRIORITIES),
  projectId: z.uuid(),
  projectName: z.string(),
  taskGroupId: z.uuid(),
  taskGroupName: z.string(),
};

export const myTasksResponseSchema = z
  .object({
    tasks: z.array(
      z
        .object({ ...listedTaskFields, dueDate: dueDate.nullable(), createdAt: isoTimestamp })
        .openapi("MyTask")
    ),
    nextCursor: datedCursor.openapi({
      example: "1736899200|770e8400-e29b-41d4-a716-446655440000",
    }),
  })
  .openapi("MyTasksResponse");

const upcomingTasksSchema = z.array(
  z
    .object({ ...listedTaskFields, dueDate, assigneeId: z.string().nullable() })
    .openapi("UpcomingTask")
);

const bucket = (description: string) => upcomingTasksSchema.openapi({ description });

const bucketShape = {
  overdue: bucket("Due before today"),
  today: bucket("Due today"),
  this_week: bucket("Due later this week, up to Sunday"),
  next_week: bucket("Due next week, Monday to Sunday"),
  this_month: bucket("Due after next week but still this calendar month"),
  later: bucket("Everything after that"),
} satisfies Record<TimeBucket, z.ZodType>;

export const upcomingTasksResponseSchema = z
  .object({
    buckets: z.object(bucketShape).openapi({
      description:
        "This page's tasks by when they are due, counted in UTC days. Each task is in the first bucket that fits.",
    }),
    nextCursor: datedCursor,
  })
  .openapi("UpcomingTasksResponse");

const activityEntrySchema = z.object({
  id: z.string(),
  taskId: z.uuid(),
  taskTitle: z.string(),
  actorId: z.string().nullable().openapi({
    description:
      "Who made the change. Null, like `actorName` and `actorImage`, once their account is deleted.",
  }),
  actorName: z.string().nullable(),
  actorImage: z.string().nullable(),
  ...activityChangeFields,
  createdAt: isoTimestamp,
  apiTokenId: z.string().nullable().openapi({
    description:
      "The API token the change was made with. Null when a person made it, or once the token is deleted.",
  }),
  tokenName: z.string().nullable(),
});

export const projectActivityResponseSchema = z
  .object({
    activities: z.array(activityEntrySchema.openapi("ProjectActivityEntry")),
    nextCursor: datedCursor,
  })
  .openapi("ProjectActivityResponse");

export const workspaceActivityResponseSchema = z
  .object({
    activities: z.array(
      activityEntrySchema
        .extend({ projectId: z.uuid(), projectName: z.string() })
        .openapi("WorkspaceActivityEntry")
    ),
    nextCursor: datedCursor,
  })
  .openapi("WorkspaceActivityResponse");
