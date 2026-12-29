import { createRoute, OpenAPIHono, type RouteConfig } from "@hono/zod-openapi";

import {
  MY_TASKS_PERIOD_DAYS,
  type MyTasksPeriod,
  PROJECT_UPCOMING_DAYS,
} from "../../../shared/constants/dashboard";
import { MAX_FILTER_IDS } from "../../../shared/constants/limits";
import {
  myTasksQuerySchema,
  upcomingTasksQuerySchema,
  workspaceActivityQuerySchema,
} from "../../../shared/schemas/dashboard";
import {
  myTasksResponseSchema,
  projectActivityResponseSchema,
  projectDashboardResponseSchema,
  upcomingTasksResponseSchema,
  workspaceActivityResponseSchema,
  workspaceDashboardResponseSchema,
} from "../../../shared/schemas/responses/dashboard";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireReadScopeForResource,
  requireWorkspaceMember,
} from "../../middleware/authorize";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  jsonResponse,
  pathParams,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import {
  myTasks,
  projectActivity,
  projectDashboard,
  upcomingTasks,
  workspaceActivity,
  workspaceDashboard,
} from "./dashboard.handlers";

const WORKSPACE_MEMBERS =
  "**Who:** any workspace member. Owners and admins see every project; other members see the projects they were added to. A token limited to selected projects sees only those, and gets a smaller result rather than an error.";

const PROJECT_VIEWERS =
  "**Who:** anyone in the project, viewers included, and workspace owners and admins. A token must belong to the project's workspace and may not be limited to other projects.";

const TASK_READ = "**Token scope:** `task:read`.";

const notAllowedInWorkspace = refusal(
  "Not a member of this workspace, or the token belongs to another workspace or lacks a scope"
);

const notAllowedInProject = refusal(
  "No access to this project, or the token doesn't cover it or lacks a scope"
);

const projectNotFound = refusal("Project not found");

const cursorParam = {
  description:
    "`nextCursor` from the previous page. An unreadable cursor is ignored, which returns the first page.",
};

const limitParam = (description: string, bounds: { maximum: number; default: number }) => ({
  type: "integer" as const,
  minimum: 1,
  ...bounds,
  description,
});

const periodLengths = (Object.keys(MY_TASKS_PERIOD_DAYS) as MyTasksPeriod[])
  .map((period) => `\`${period}\` is ${MY_TASKS_PERIOD_DAYS[period]} days`)
  .join(", ");

const workspaceDashboardRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/dashboard",
  tags: ["Dashboard"],
  summary: "Get a workspace's dashboard",
  description: `Returns totals for the workspace. \`projects\` lists every project the caller can see and \`archivedSummary\` totals those that aren't active. Everything else counts active projects only. A task is overdue when it was due before today, and days are UTC days.\n\n${WORKSPACE_MEMBERS}\n\n**Token scopes:** \`task:read\` and \`project:read\`, because the reply holds both.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(workspaceDashboardResponseSchema, "The dashboard"),
    401: unauthorized,
    403: notAllowedInWorkspace,
  },
});

const { shape: myTasksQuery } = myTasksQuerySchema;

const myTasksRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/dashboard/my-tasks",
  tags: ["Dashboard"],
  summary: "List the tasks assigned to you",
  description: `Returns the incomplete tasks assigned to the caller in the workspace's active projects, the earliest due first and those without a due date last.\n\nA task has to pass every filter given. Two pairs are the exception: \`noDueDate\` adds undated tasks to a \`dueDateFrom\`/\`dueDateTo\` range, and \`noLabel\` adds unlabelled tasks to \`labelNames\`. Dates are UTC days, whatever time zone the caller is in.\n\n${WORKSPACE_MEMBERS}\n\n${TASK_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: {
    params: pathParams("workspaceId"),
    query: myTasksQuerySchema.extend({
      limit: myTasksQuery.limit.openapi(
        limitParam("Tasks per page", { maximum: 200, default: 50 })
      ),
      cursor: myTasksQuery.cursor.openapi(cursorParam),
      period: myTasksQuery.period.openapi({
        description: `Only tasks due by the end of the last day of this period, counted from today: ${periodLengths}. Overdue tasks are included. Undated tasks never are, even with \`noDueDate\`.`,
      }),
      projectIds: myTasksQuery.projectIds.openapi({
        description: `Only tasks in these projects. Comma-separated project IDs, at most ${MAX_FILTER_IDS}. A project the caller can't see adds nothing.`,
      }),
      taskGroupIds: myTasksQuery.taskGroupIds.openapi({
        description: `Only tasks in these columns. Comma-separated task group IDs, at most ${MAX_FILTER_IDS}.`,
      }),
      priority: myTasksQuery.priority.openapi({
        description:
          "Only tasks with one of these priorities. Comma-separated: `urgent`, `high`, `medium`, `low`, `none`.",
        example: "urgent,high",
      }),
      dueDateFrom: myTasksQuery.dueDateFrom.openapi({
        description: "Only tasks due on or after this day, as `YYYY-MM-DD`",
        example: "2025-01-15",
      }),
      dueDateTo: myTasksQuery.dueDateTo.openapi({
        description: "Only tasks due on or before this day, as `YYYY-MM-DD`",
        example: "2025-01-31",
      }),
      noDueDate: myTasksQuery.noDueDate.openapi({
        description: "`true` for tasks without a due date, as well as any in the date range given",
      }),
      labelNames: myTasksQuery.labelNames.openapi({
        description:
          "Only tasks with one of these labels. Comma-separated label names, not IDs, because each project has its own labels: at most 50, each up to 30 characters. Upper and lower case match for the letters A to Z.",
        example: "Bug,Frontend",
      }),
      noLabel: myTasksQuery.noLabel.openapi({
        description: "`true` for tasks without a label, as well as any with the labels given",
      }),
    }),
  },
  responses: {
    200: jsonResponse(myTasksResponseSchema, "One page of tasks"),
    400: validationFailed,
    401: unauthorized,
    403: notAllowedInWorkspace,
  },
});

const upcomingTasksRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/dashboard/upcoming",
  tags: ["Dashboard"],
  summary: "List dated tasks by when they are due",
  description: `Returns the incomplete tasks that have a due date in the workspace's active projects, whoever they are assigned to, the earliest due first. Each page is sorted into buckets by due day, overdue tasks included, so a bucket can continue on the next page. Days are UTC days and weeks start on Monday.\n\n${WORKSPACE_MEMBERS}\n\n${TASK_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: {
    params: pathParams("workspaceId"),
    query: upcomingTasksQuerySchema.extend({
      limit: upcomingTasksQuerySchema.shape.limit.openapi(
        limitParam("Tasks per page, over all buckets together", { maximum: 200, default: 50 })
      ),
      cursor: upcomingTasksQuerySchema.shape.cursor.openapi(cursorParam),
    }),
  },
  responses: {
    200: jsonResponse(upcomingTasksResponseSchema, "One page of tasks in their buckets"),
    400: validationFailed,
    401: unauthorized,
    403: notAllowedInWorkspace,
  },
});

const workspaceActivityRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/activity",
  tags: ["Activity"],
  summary: "List task changes across a workspace",
  description: `Returns the changes made to tasks in every project the caller can see, newest first. \`oldValue\` and \`newValue\` can hold the text of the field that changed.\n\n${WORKSPACE_MEMBERS}\n\n${TASK_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: {
    params: pathParams("workspaceId"),
    query: workspaceActivityQuerySchema.extend({
      limit: workspaceActivityQuerySchema.shape.limit.openapi(
        limitParam("Changes per page", { maximum: 50, default: 15 })
      ),
      cursor: workspaceActivityQuerySchema.shape.cursor.openapi(cursorParam),
    }),
  },
  responses: {
    200: jsonResponse(workspaceActivityResponseSchema, "One page of changes"),
    400: validationFailed,
    401: unauthorized,
    403: notAllowedInWorkspace,
  },
});

const projectDashboardRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/dashboard",
  tags: ["Dashboard"],
  summary: "Get a project's dashboard",
  description: `Returns totals for one project, its overdue tasks, and those due from today to the end of the day ${PROJECT_UPCOMING_DAYS} days from now. A task is overdue when it was due before today, and days are UTC days.\n\n${PROJECT_VIEWERS}\n\n**Token scopes:** \`task:read\` and \`project:read\`, because the reply includes the project's budget.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(projectDashboardResponseSchema, "The dashboard"),
    401: unauthorized,
    403: notAllowedInProject,
    404: projectNotFound,
  },
});

// Not request.query: that would validate, and this route answers 200 to any limit.
const unvalidatedPaging: RouteConfig["parameters"] = [
  {
    name: "limit",
    in: "query",
    schema: { type: "integer", minimum: 1, maximum: 50, default: 15 },
    description:
      "Changes per page. A value outside 1 to 50 is moved to the nearest end instead of refused, except that 0 and anything that isn't a number count as 15.",
  },
  { name: "cursor", in: "query", schema: { type: "string" }, ...cursorParam },
];

const projectActivityRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/activity",
  tags: ["Activity"],
  summary: "List task changes in a project",
  description: `Returns the changes made to the project's tasks, newest first. \`oldValue\` and \`newValue\` can hold the text of the field that changed.\n\n${PROJECT_VIEWERS}\n\n${TASK_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  parameters: unvalidatedPaging,
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(projectActivityResponseSchema, "One page of changes"),
    401: unauthorized,
    403: notAllowedInProject,
    404: projectNotFound,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const taskReadScope = requireReadScopeForResource("task");
const projectReadScope = requireReadScopeForResource("project");

app.use("/workspaces/:workspaceId/dashboard", taskReadScope, projectReadScope);
app.use("/workspaces/:workspaceId/dashboard/my-tasks", taskReadScope);
app.use("/workspaces/:workspaceId/dashboard/upcoming", taskReadScope);
app.use("/workspaces/:workspaceId/activity", taskReadScope);
app.use("/projects/:projectId/dashboard", taskReadScope, projectReadScope);
app.use("/projects/:projectId/activity", taskReadScope);

registerRoute(app, workspaceDashboardRoute, workspaceDashboard);
registerRoute(app, myTasksRoute, myTasks);
registerRoute(app, upcomingTasksRoute, upcomingTasks);
registerRoute(app, workspaceActivityRoute, workspaceActivity);
registerRoute(app, projectDashboardRoute, projectDashboard);
registerRoute(app, projectActivityRoute, projectActivity);

export default app;
