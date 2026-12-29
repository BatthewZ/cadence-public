import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  createWorkspaceResponseSchema,
  exportWorkspaceResponseSchema,
  getWorkspaceResponseSchema,
  importRefusedResponseSchema,
  importWorkspaceResponseSchema,
  listWorkspaceMembersResponseSchema,
  listWorkspacesResponseSchema,
  updateMemberRoleResponseSchema,
  updateWorkspaceResponseSchema,
  workspaceFreshnessResponseSchema,
} from "../../../shared/schemas/responses/workspaces";
import {
  createWorkspaceSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from "../../../shared/schemas/workspace";
import { MAX_IMPORT_FILE_BYTES } from "../../../shared/schemas/workspace-export";
import type { AppEnv } from "../../env";
import {
  requireReadScopeForResource,
  requireWorkspaceMember,
  requireWorkspaceRole,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  jsonBody,
  jsonResponse,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import apiTokensRoutes from "./api-tokens.routes";
import { exportWorkspace } from "./export.handlers";
import { getWorkspaceFreshness } from "./freshness.handler";
import { importWorkspaceData } from "./import.handlers";
import {
  createWorkspace,
  deleteWorkspace,
  getWorkspace,
  listMembers,
  listWorkspaces,
  removeMember,
  updateMemberRole,
  updateWorkspace,
} from "./workspaces.handlers";

const MAX_IMPORT_FILE_MB = MAX_IMPORT_FILE_BYTES / (1024 * 1024);

const missingScope = (scope: string) => refusal(`The token lacks the \`${scope}\` scope`);

const notAMember = refusal(
  "The caller isn't a member of the workspace, or it doesn't exist, or the token lacks the scope or belongs to another workspace"
);

const notAnAdmin = refusal(
  "The caller isn't an owner or admin of the workspace, or the token lacks the scope or belongs to another workspace"
);

const workspaceGone = refusal("The workspace was deleted while the request was being handled");

const slugTaken = refusal("The workspace's owner already has a workspace with this slug");

const switchParameter = (name: string, description: string) => ({
  name,
  in: "query" as const,
  required: false,
  schema: { type: "string" as const },
  description: `\`true\` or \`1\` turns this on; any other value leaves it off. ${description}`,
});

const listWorkspacesRoute = createRoute({
  method: "get",
  path: "/workspaces",
  tags: ["Workspaces"],
  summary: "List your workspaces",
  description: `Returns the workspaces the caller is a member of, in no particular order, each with its number of members and the caller's role.

A token sees only the workspace it belongs to, whatever its project limit.

**Who:** anyone signed in. **Token scope:** \`workspace:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  responses: {
    200: jsonResponse(listWorkspacesResponseSchema, "The caller's workspaces"),
    401: unauthorized,
    403: missingScope("workspace:read"),
  },
});

const createWorkspaceRoute = createRoute({
  method: "post",
  path: "/workspaces",
  tags: ["Workspaces"],
  summary: "Create a workspace",
  description: `Creates a workspace and makes the caller its owner. \`slug\` is the workspace's part of the web address. It has to be unique only among the caller's own workspaces.

**Who:** anyone signed in. **Token scope:** \`workspace:write\`. A token can create a workspace but not use it afterwards, because it stays tied to the workspace it was made in.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: { body: jsonBody(createWorkspaceSchema) },
  responses: {
    201: jsonResponse(createWorkspaceResponseSchema, "Workspace created"),
    400: validationFailed,
    401: unauthorized,
    403: missingScope("workspace:write"),
    409: slugTaken,
  },
});

const getWorkspaceRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}",
  tags: ["Workspaces"],
  summary: "Get a workspace",
  description: `Returns the workspace with its number of members and its \`policy\`. Every policy setting is always present, with its default if nobody has changed it.

**Who:** workspace members in any role. **Token scope:** \`workspace:read\`. A token limited to some projects gets the same reply.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(getWorkspaceResponseSchema, "The workspace"),
    401: unauthorized,
    403: notAMember,
    404: workspaceGone,
  },
});

const updateWorkspaceRoute = createRoute({
  method: "patch",
  path: "/workspaces/{workspaceId}",
  tags: ["Workspaces"],
  summary: "Update a workspace",
  description: `Changes the name, slug, description, theme or policy. Fields you leave out keep their value; \`null\` removes the description, or returns the theme to the default.

\`policy\` is merged: send only the settings you want to change. An unknown setting is refused. The one setting is \`allowMemberProjectCreation\` (\`true\` by default). When it is \`false\`, only owners and admins can create or duplicate projects.

**Who:** workspace owners and admins. **Token scope:** \`workspace:write\`. A token limited to some projects may do this too, because settings belong to the workspace.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId"), body: jsonBody(updateWorkspaceSchema) },
  responses: {
    200: jsonResponse(updateWorkspaceResponseSchema, "Workspace updated"),
    400: validationFailed,
    401: unauthorized,
    403: notAnAdmin,
    404: workspaceGone,
    409: slugTaken,
  },
});

const deleteWorkspaceRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}",
  tags: ["Workspaces"],
  summary: "Delete a workspace",
  description: `Permanently deletes the workspace with its projects, tasks, teams, invitations and webhooks. Everyone's API tokens and calendar feeds for it stop working.

**Who:** the workspace's owner. **Token scope:** \`workspace:write\`. There is no \`workspace:delete\`. A token limited to some projects is refused, because this deletes every project.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner")],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Workspace deleted"),
    401: unauthorized,
    403: refusal(
      "The caller isn't the workspace's owner, or the token lacks the scope, belongs to another workspace or is limited to some projects"
    ),
  },
});

const getWorkspaceFreshnessRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/freshness",
  tags: ["Workspaces"],
  summary: "Check whether a workspace has changed",
  description: `Returns when the workspace, its projects and its tasks last changed, and how many projects and tasks there are. It is a cheap way to notice other people's changes: ask every few seconds, and load the data again when a value differs from the last one.

Compare the counts too. Deleting something lowers a count without moving a timestamp.

The units differ: \`freshness.workspace\` is in milliseconds, and \`freshness.projects\` and \`freshness.tasks\` are in seconds.

A reply may be up to two seconds old, because everyone in the workspace shares one cached copy (\`Cache-Control: public, s-maxage=2\`).

**Who:** workspace members in any role. **Token scope:** \`workspace:read\`. The times and counts cover every project in the workspace, including those the caller can't open and those outside a token's project limit. The reply names none of them.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(workspaceFreshnessResponseSchema, "Times of the last changes, and counts"),
    401: unauthorized,
    403: notAMember,
  },
});

const exportWorkspaceRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/export",
  tags: ["Workspaces"],
  summary: "Export a workspace",
  description: `Downloads the whole workspace as one JSON file: settings, members, teams, webhooks, invitations, and every project with its columns, labels, tasks, subtasks and comments. \`POST /workspaces/{workspaceId}/import\` reads this format.

People appear as a \`ref\` into the \`users\` list, which also holds people who have left but whose name is still on some work.

Files aren't included, only their names and the addresses to download them from. Webhook secrets and invitation tokens are never included.

The reply has \`Content-Disposition: attachment\` with the name \`<slug>-export-<YYYY-MM-DD>.json\`. Each export is recorded in the workspace's audit log.

**Who:** workspace owners and admins. **Token scope:** \`workspace:read\`. A token limited to some projects is refused, because the file holds every project: use \`GET /projects/{projectId}/export/csv\` instead. **Rate limit:** 5 requests per hour.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireWorkspaceRole("owner", "admin"),
    rateLimit({
      max: 5,
      windowSeconds: 3600,
      prefix: "workspace-export",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: { params: pathParams("workspaceId") },
  parameters: [
    switchParameter(
      "includeActivity",
      "Adds each task's history as `activity`. Without it, tasks have no `activity` field at all."
    ),
  ],
  responses: {
    200: jsonResponse(exportWorkspaceResponseSchema, "The export file"),
    401: unauthorized,
    403: refusal(
      "The caller isn't an owner or admin of the workspace, or the token lacks the scope, belongs to another workspace or is limited to some projects"
    ),
    404: workspaceGone,
    429: rateLimited,
  },
});

const importWorkspaceRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/import",
  tags: ["Workspaces"],
  summary: "Import projects from a file",
  description: `Creates new projects from a Cadence workspace export or a Trello board export. The kind of file is detected. Projects already in the workspace are never read or changed.

Try it with \`dryRun\` first: the reply says what would be created, and nothing is. The server doesn't keep the file, so send it again to import it.

People are matched by email address, ignoring case, to members of this workspace. Tasks of anyone else become unassigned, and \`unmatchedUsers\` lists those people. The caller becomes an admin of every imported project.

Each project is imported completely or not at all. One that fails is listed in \`failedProjects\`, and the others are still imported.

Workspace settings, members, teams, webhooks, invitations, attached files and task history aren't imported. \`skipped\` counts what was left out. Each import is recorded in the workspace's audit log; a dry run isn't.

**Who:** workspace owners and admins. **Token scope:** \`workspace:write\`. A token limited to some projects may import too, but can't open the projects it creates. **Rate limit:** 10 requests per hour, dry runs included.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireWorkspaceRole("owner", "admin"),
    rateLimit({
      max: 10,
      windowSeconds: 3600,
      prefix: "workspace-import",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: {
    params: pathParams("workspaceId"),
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          // Not a zod schema: zod-openapi would validate it and answer before the handler's own refusals.
          schema: {
            type: "object",
            required: ["file"],
            properties: {
              file: {
                type: "string",
                format: "binary",
                description: `The JSON export file, at most ${MAX_IMPORT_FILE_MB} MB.`,
              },
            },
          },
        },
      },
    },
  },
  parameters: [switchParameter("dryRun", "Checks the file and creates nothing.")],
  responses: {
    200: jsonResponse(importWorkspaceResponseSchema, "What was imported, or would be"),
    400: jsonResponse(
      importRefusedResponseSchema,
      "No `file` was sent, or it isn't valid JSON, isn't a format that can be imported, or has invalid content. Nothing was imported."
    ),
    401: unauthorized,
    403: notAnAdmin,
    413: jsonResponse(
      importRefusedResponseSchema,
      `The file is larger than ${MAX_IMPORT_FILE_MB} MB`
    ),
    429: rateLimited,
  },
});

const listMembersRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/members",
  tags: ["Workspace Members"],
  summary: "List a workspace's members",
  description: `Returns everyone in the workspace with their role, name and email address, in no particular order.

**Who:** workspace members in any role. **Token scope:** \`workspace:read\`. A token limited to some projects gets the same reply, because members belong to the workspace.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(listWorkspaceMembersResponseSchema, "The workspace's members"),
    401: unauthorized,
    403: notAMember,
  },
});

const updateMemberRoleRoute = createRoute({
  method: "patch",
  path: "/workspaces/{workspaceId}/members/{userId}",
  tags: ["Workspace Members"],
  summary: "Change a member's role",
  description: `Makes a member an \`admin\` or a \`member\`. An admin can open and manage every project in the workspace.

**Webhook event:** \`workspace.member_role_changed\`, unless they already had the role.

**Who:** the owner can change anyone's role but their own. Admins can't make anyone an admin or change another admin, so for them only setting a \`member\` to \`member\` succeeds, which changes nothing. **Token scope:** \`workspace:write\`. A token limited to some projects may do this too, though it affects the person's access to every project.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: {
    params: pathParams("workspaceId", "userId"),
    body: jsonBody(updateMemberRoleSchema),
  },
  responses: {
    200: jsonResponse(updateMemberRoleResponseSchema, "The member's role, without their profile"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "The caller's role doesn't allow this change, nobody can change the owner's role, or the token lacks the scope or belongs to another workspace"
    ),
    404: refusal("The person isn't a member of the workspace"),
    409: refusal("Their role changed while this request was being handled. Nothing was saved."),
  },
});

const removeMemberRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/members/{userId}",
  tags: ["Workspace Members"],
  summary: "Remove a member from a workspace",
  description: `Takes the person out of the workspace, all its projects and all its teams at once. Their other workspaces aren't affected.

This also ends their API tokens and calendar feed address for this workspace for good. If they are invited back, they need new ones.

**Webhook event:** \`workspace.member_removed\`.

**Who:** the owner can remove anyone else. Admins can remove members, but not other admins. Nobody can remove themselves or the owner. **Token scope:** \`workspace:write\`. A token limited to some projects is refused, because this ends the person's access to every project.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId", "userId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Member removed"),
    400: refusal("The caller tried to remove themselves"),
    401: unauthorized,
    403: refusal(
      "The caller's role doesn't allow removing this person, or the token lacks the scope, belongs to another workspace or is limited to some projects"
    ),
    404: refusal("The person isn't a member of the workspace"),
    409: refusal("Their role changed while this request was being handled. Nobody was removed."),
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const workspaceReadScope = requireReadScopeForResource("workspace");
const workspaceWriteScope = requireWriteScopeForResource({ resource: "workspace" });

app.use("/workspaces", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId/freshness", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId/members", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId/members/:userId", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId/export", workspaceReadScope, workspaceWriteScope);
app.use("/workspaces/:workspaceId/import", workspaceReadScope, workspaceWriteScope);

app.route("/", apiTokensRoutes);

registerRoute(app, listWorkspacesRoute, listWorkspaces);
registerRoute(app, getWorkspaceRoute, getWorkspace);
registerRoute(app, createWorkspaceRoute, createWorkspace);
registerRoute(app, getWorkspaceFreshnessRoute, getWorkspaceFreshness);
registerRoute(app, exportWorkspaceRoute, exportWorkspace);
registerRoute(app, importWorkspaceRoute, importWorkspaceData);
registerRoute(app, updateWorkspaceRoute, updateWorkspace);
registerRoute(app, deleteWorkspaceRoute, deleteWorkspace);
registerRoute(app, listMembersRoute, listMembers);
registerRoute(app, updateMemberRoleRoute, updateMemberRole);
registerRoute(app, removeMemberRoute, removeMember);

export default app;
