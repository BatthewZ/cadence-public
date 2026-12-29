import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { MAX_FILTER_IDS } from "../../../shared/constants/limits";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  listTaskGroupsResponseSchema,
  listWorkspaceTaskGroupsResponseSchema,
  taskGroupResponseSchema,
} from "../../../shared/schemas/responses/task-groups";
import {
  createTaskGroupSchema,
  reorderTaskGroupSchema,
  updateTaskGroupSchema,
  workspaceTaskGroupsQuerySchema,
} from "../../../shared/schemas/task-group";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireReadScopeForResource,
  requireWorkspaceMember,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  ADMINS,
  EDITORS,
  jsonBody,
  jsonResponse,
  pathParams,
  READERS,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import {
  createTaskGroup,
  deleteTaskGroup,
  listTaskGroups,
  listWorkspaceTaskGroups,
  reorderTaskGroup,
  updateTaskGroup,
} from "./task-groups.handlers";

const forbidden = refusal(
  "The caller has no access to the project or a role below the one required, or the token lacks the scope or the project"
);

const projectNotFound = refusal("Project not found");

const taskGroupNotFound = refusal("Task group not found");

const createTaskGroupRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/task-groups",
  tags: ["Task Groups"],
  summary: "Create a task group",
  description: `Creates a task group (a board column) at the end of the project.

An optional client-generated \`id\` (UUID) becomes the group's id.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin", "member")],
  request: { params: pathParams("projectId"), body: jsonBody(createTaskGroupSchema) },
  responses: {
    201: jsonResponse(taskGroupResponseSchema, "Task group created"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: refusal("The client-supplied `id` is already taken (`code: id_conflict`)"),
  },
});

const listTaskGroupsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/task-groups",
  tags: ["Task Groups"],
  summary: "List a project's task groups",
  description: `Returns every task group in the project in board order, each with its number of tasks.

${READERS} **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(listTaskGroupsResponseSchema, "The project's task groups"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const listWorkspaceTaskGroupsRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/task-groups",
  tags: ["Task Groups"],
  summary: "List task groups across projects",
  description: `Returns the task groups of the projects you name, ordered by \`projectId\`, then by board order.

A project is left out without an error if it isn't in this workspace, or the caller or the token has no access to it.

**Who:** workspace members. Owners and admins see every project; other members see the projects they belong to. **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: {
    params: pathParams("workspaceId"),
    query: workspaceTaskGroupsQuerySchema.extend({
      projectIds: workspaceTaskGroupsQuerySchema.shape.projectIds.describe(
        `Comma-separated project IDs, 1 to ${MAX_FILTER_IDS}.`
      ),
    }),
  },
  responses: {
    200: jsonResponse(listWorkspaceTaskGroupsResponseSchema, "Task groups of the named projects"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "The caller isn't a member of the workspace, or the token lacks the scope or belongs to another workspace"
    ),
  },
});

const updateTaskGroupRoute = createRoute({
  method: "patch",
  path: "/task-groups/{taskGroupId}",
  tags: ["Task Groups"],
  summary: "Update a task group",
  description: `Changes the name, color or completion setting. Fields you leave out keep their value; \`color: null\` removes the color.

Changing \`isCompletionGroup\` doesn't complete or reopen the tasks already in the group.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("taskGroup", "admin", "member")],
  request: { params: pathParams("taskGroupId"), body: jsonBody(updateTaskGroupSchema) },
  responses: {
    200: jsonResponse(taskGroupResponseSchema, "Task group updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskGroupNotFound,
  },
});

const deleteTaskGroupRoute = createRoute({
  method: "delete",
  path: "/task-groups/{taskGroupId}",
  tags: ["Task Groups"],
  summary: "Delete a task group",
  description: `Deletes the group and moves its tasks to the end of another group in the same project, keeping their order. The move doesn't complete or reopen them.

${ADMINS} **Token scope:** \`task:delete\`, which \`write:*\` doesn't include.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("taskGroup", "admin")],
  request: { params: pathParams("taskGroupId") },
  parameters: [
    {
      name: "targetGroupId",
      in: "query",
      required: true,
      schema: { type: "string" },
      description: "The group that takes over the tasks: another group in the same project.",
    },
  ],
  responses: {
    200: jsonResponse(okResponseSchema, "Task group deleted and its tasks moved"),
    400: refusal("`targetGroupId` is missing, or names the group being deleted"),
    401: unauthorized,
    403: forbidden,
    404: refusal("Task group not found, or `targetGroupId` isn't a group in this project"),
  },
});

const reorderTaskGroupRoute = createRoute({
  method: "patch",
  path: "/task-groups/{taskGroupId}/reorder",
  tags: ["Task Groups"],
  summary: "Move a task group on the board",
  description: `Sets the group's \`position\`, a fractional index that sorts between its new neighbours.

If another group already holds that position, this one lands right after it. Use the \`position\` in the reply, not the one you sent.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("taskGroup", "admin", "member")],
  request: { params: pathParams("taskGroupId"), body: jsonBody(reorderTaskGroupSchema) },
  responses: {
    200: jsonResponse(taskGroupResponseSchema, "Task group moved"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskGroupNotFound,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const taskReadScope = requireReadScopeForResource("task");
const taskWriteScope = requireWriteScopeForResource({ resource: "task", allowDelete: true });

app.use("/projects/:projectId/task-groups", taskReadScope, taskWriteScope);
app.use("/workspaces/:workspaceId/task-groups", taskReadScope, taskWriteScope);
app.use("/task-groups/:taskGroupId", taskReadScope, taskWriteScope);
app.use("/task-groups/:taskGroupId/reorder", taskReadScope, taskWriteScope);

registerRoute(app, createTaskGroupRoute, createTaskGroup);
registerRoute(app, listTaskGroupsRoute, listTaskGroups);
registerRoute(app, listWorkspaceTaskGroupsRoute, listWorkspaceTaskGroups);
registerRoute(app, updateTaskGroupRoute, updateTaskGroup);
registerRoute(app, deleteTaskGroupRoute, deleteTaskGroup);
registerRoute(app, reorderTaskGroupRoute, reorderTaskGroup);

export default app;
