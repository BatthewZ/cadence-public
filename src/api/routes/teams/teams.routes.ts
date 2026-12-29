import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  addTeamMemberResponseSchema,
  listTeamsResponseSchema,
  teamDetailResponseSchema,
  teamResponseSchema,
} from "../../../shared/schemas/responses/teams";
import {
  addTeamMemberSchema,
  createTeamSchema,
  updateTeamSchema,
} from "../../../shared/schemas/team";
import type { AppEnv } from "../../env";
import {
  requireReadScopeForResource,
  requireWorkspaceMember,
  requireWorkspaceRole,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  jsonBody,
  jsonResponse,
  pathParams,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import {
  addTeamMember,
  createTeam,
  deleteTeam,
  getTeamDetail,
  listTeams,
  removeTeamMember,
  updateTeam,
} from "./teams.handlers";

const WHAT_TEAMS_DO =
  "A team is only a named list of workspace members: it gives no access to projects, and tasks can't be assigned to it.";

const MEMBERS_MAY_READ =
  "**Who:** workspace members in any role. **Token scope:** `team:read`. A token limited to some projects gets the same reply, because teams belong to the workspace.";

const ADMINS_MAY_WRITE =
  "**Who:** workspace owners and admins. **Token scope:** `team:write`. A token limited to some projects may do this too, because teams belong to the workspace.";

const forbiddenToRead = refusal(
  "The caller isn't a member of the workspace, or the token lacks the scope or belongs to another workspace"
);

const forbiddenToWrite = refusal(
  "The caller isn't an owner or admin of the workspace, or the token lacks the scope or belongs to another workspace"
);

const teamNotFound = refusal("No such team in this workspace");

const createTeamRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/teams",
  tags: ["Teams"],
  summary: "Create a team",
  description: `Creates an empty team in the workspace. Two teams may have the same name.

${WHAT_TEAMS_DO}

${ADMINS_MAY_WRITE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId"), body: jsonBody(createTeamSchema) },
  responses: {
    201: jsonResponse(teamResponseSchema, "Team created"),
    400: validationFailed,
    401: unauthorized,
    403: forbiddenToWrite,
  },
});

const listTeamsRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/teams",
  tags: ["Teams"],
  summary: "List a workspace's teams",
  description: `Returns every team in the workspace with its number of members, in no particular order.

${WHAT_TEAMS_DO}

${MEMBERS_MAY_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(listTeamsResponseSchema, "The workspace's teams"),
    401: unauthorized,
    403: forbiddenToRead,
  },
});

const getTeamRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/teams/{teamId}",
  tags: ["Teams"],
  summary: "Get a team and its members",
  description: `Returns the team and everyone in it. The team's fields are at the top level of the reply, not under \`team\` as in the other replies.

${MEMBERS_MAY_READ}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId", "teamId") },
  responses: {
    200: jsonResponse(teamDetailResponseSchema, "The team and its members"),
    401: unauthorized,
    403: forbiddenToRead,
    404: teamNotFound,
  },
});

const updateTeamRoute = createRoute({
  method: "patch",
  path: "/workspaces/{workspaceId}/teams/{teamId}",
  tags: ["Teams"],
  summary: "Update a team",
  description: `Changes the name or description. Fields you leave out keep their value; \`description: null\` removes the description.

${ADMINS_MAY_WRITE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId", "teamId"), body: jsonBody(updateTeamSchema) },
  responses: {
    200: jsonResponse(teamResponseSchema, "Team updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbiddenToWrite,
    404: teamNotFound,
  },
});

const deleteTeamRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/teams/{teamId}",
  tags: ["Teams"],
  summary: "Delete a team",
  description: `Deletes the team. The people in it stay in the workspace and keep their projects.

${ADMINS_MAY_WRITE} There is no \`team:delete\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId", "teamId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Team deleted"),
    401: unauthorized,
    403: forbiddenToWrite,
    404: teamNotFound,
  },
});

const addTeamMemberRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/teams/{teamId}/members",
  tags: ["Teams"],
  summary: "Add someone to a team",
  description: `Adds a member of the workspace to the team. \`role\` is \`member\` unless you send \`lead\`; neither role grants any permission.

${ADMINS_MAY_WRITE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId", "teamId"), body: jsonBody(addTeamMemberSchema) },
  responses: {
    201: jsonResponse(addTeamMemberResponseSchema, "Added to the team"),
    400: badRequest("The body is invalid, or the person isn't a member of the workspace"),
    401: unauthorized,
    403: forbiddenToWrite,
    404: teamNotFound,
    409: refusal("The person is already in the team"),
  },
});

const removeTeamMemberRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/teams/{teamId}/members/{userId}",
  tags: ["Teams"],
  summary: "Remove someone from a team",
  description: `Takes the person out of the team. They stay in the workspace and keep their projects.

${ADMINS_MAY_WRITE} There is no \`team:delete\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId", "teamId", "userId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Removed from the team"),
    401: unauthorized,
    403: forbiddenToWrite,
    404: refusal("No such team in this workspace, or the person isn't in it"),
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const teamReadScope = requireReadScopeForResource("team");
const teamWriteScope = requireWriteScopeForResource({ resource: "team" });

app.use("/workspaces/:workspaceId/teams", teamReadScope, teamWriteScope);
app.use("/workspaces/:workspaceId/teams/:teamId", teamReadScope, teamWriteScope);
app.use("/workspaces/:workspaceId/teams/:teamId/members", teamReadScope, teamWriteScope);
app.use("/workspaces/:workspaceId/teams/:teamId/members/:userId", teamReadScope, teamWriteScope);

registerRoute(app, createTeamRoute, createTeam);
registerRoute(app, listTeamsRoute, listTeams);
registerRoute(app, getTeamRoute, getTeamDetail);
registerRoute(app, updateTeamRoute, updateTeam);
registerRoute(app, deleteTeamRoute, deleteTeam);
registerRoute(app, addTeamMemberRoute, addTeamMember);
registerRoute(app, removeTeamMemberRoute, removeTeamMember);

export default app;
