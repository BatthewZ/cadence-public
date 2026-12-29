import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import {
  createLabelSchema,
  MAX_LABELS_PER_PROJECT,
  updateLabelSchema,
} from "../../../shared/schemas/label";
import {
  addProjectMemberSchema,
  createProjectSchema,
  duplicateProjectSchema,
  reorderProjectSchema,
  updateProjectMemberRoleSchema,
  updateProjectSchema,
} from "../../../shared/schemas/project";
import {
  applyUnsplashCoverResponseSchema,
  unsplashPhotoSchema,
  uploadCoverResponseSchema,
} from "../../../shared/schemas/responses/covers";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  createLabelResponseSchema,
  deleteLabelResponseSchema,
  listLabelsResponseSchema,
  listWorkspaceLabelsResponseSchema,
  updateLabelResponseSchema,
} from "../../../shared/schemas/responses/labels";
import {
  createProjectResponseSchema,
  duplicateProjectResponseSchema,
  getProjectResponseSchema,
  listProjectMembersResponseSchema,
  listProjectsResponseSchema,
  projectFreshnessResponseSchema,
  projectMembershipResponseSchema,
  updateProjectResponseSchema,
} from "../../../shared/schemas/responses/projects";
import {
  deleteSavedViewResponseSchema,
  listSavedViewsResponseSchema,
  savedViewResponseSchema,
} from "../../../shared/schemas/responses/saved-views";
import {
  createSavedViewSchema,
  MAX_SAVED_VIEWS_PER_PROJECT_USER,
  SAVED_VIEW_MAX_PARAM_LENGTH,
  SAVED_VIEW_MAX_PARAMS,
  updateSavedViewSchema,
} from "../../../shared/schemas/saved-view";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "../../../shared/schemas/upload";
import { createWebhookSchema, updateWebhookSchema } from "../../../shared/schemas/webhook";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireProjectCreation,
  requireReadScopeForResource,
  requireWorkspaceMember,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { noStoreCacheControl } from "../../middleware/cache-control";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  ADMINS,
  badRequest,
  EDITORS,
  jsonBody,
  jsonResponse,
  pathParams,
  rateLimited,
  READERS,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import { fileUploadBody } from "../uploads/file-upload-body";
import {
  CREATE_WEBHOOK_TEXT,
  DELETE_WEBHOOK_TEXT,
  GET_WEBHOOK_TEXT,
  LIST_WEBHOOKS_TEXT,
  TEST_WEBHOOK_TEXT,
  UPDATE_WEBHOOK_TEXT,
  webhookCreated,
  webhookDeleted,
  webhookLimitReached,
  webhookList,
  webhookTested,
  webhookUpdated,
  webhookWithDeliveries,
} from "../webhooks/webhooks.routes.docs";
import { exportProjectCsv } from "./export-csv.handler";
import { getProjectFreshness } from "./freshness.handler";
import {
  createLabel,
  deleteLabel,
  listLabels,
  listWorkspaceLabels,
  updateLabel,
} from "./labels.handlers";
import {
  createProjectWebhook,
  deleteProjectWebhook,
  getProjectWebhook,
  listProjectWebhooks,
  testProjectWebhook,
  updateProjectWebhook,
} from "./project-webhooks.handlers";
import {
  addMember,
  applyProjectUnsplashCover,
  createProject,
  deleteProject,
  deleteProjectCover,
  duplicateProject,
  getProject,
  listMembers,
  listProjects,
  removeMember,
  reorderProject,
  updateMemberRole,
  updateProject,
  uploadProjectCover,
} from "./projects.handlers";
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
} from "./saved-views.handlers";

const WHO_CREATES_PROJECTS =
  "workspace owners and admins, and members while the workspace lets members create projects (`allowMemberProjectCreation`, on by default)";
const DELETE_SCOPE =
  "**Token scope:** `project:delete`, which neither `project:write` nor `write:*` includes.";
const NEW_PROJECT_UNSEEN =
  "A token limited to selected projects can't open the project it creates, because it isn't one of them.";
const WHAT_A_MEMBER_SEES =
  "Workspace owners and admins see every project, members only the projects they belong to, and a token limited to selected projects only those.";

const VIEW_FIELDS = `- \`name\`: unique among the caller's views in the project, ignoring case.
- \`state.tab\`: the tab that is open. Any short string is accepted.
- \`state.params\`: the filters and grouping in the page's URL, at most ${SAVED_VIEW_MAX_PARAMS} entries with names of at most 40 characters and values of at most ${SAVED_VIEW_MAX_PARAM_LENGTH} characters. Unknown names are kept.`;

const workspaceForbidden = refusal(
  "The caller isn't a member of the workspace, or the token lacks the scope or the workspace"
);

const forbidden = refusal(
  "The caller has no access to the project or a role below the one required, or the token lacks the scope or the project"
);

const projectNotFound = refusal("Project not found");

const labelNotFound = refusal("Project not found, or it has no such label");

const memberNotFound = refusal(
  "Project not found, or the user isn't a member of it. A workspace owner or admin can open a project without being a member."
);

const viewNotFound = refusal(
  "Project not found, or no such view, or it is someone else's. The reply doesn't say which."
);

const projectWebhookNotFound = refusal("Project not found, or it has no such webhook");

const storageNotConfigured = refusal("File storage is not configured on this server");

const labelNameTaken = refusal(
  "The project already has a label with this name, whatever its upper or lower case"
);

const viewNameTaken = refusal(
  "The caller already has a view with this name in the project, whatever its upper or lower case"
);

const projectWebhookRefused = badRequest(
  "Validation failed, the `url` isn't allowed, or `events` has workspace or invitation events"
);

const perMinute = (max: number, prefix: string) =>
  rateLimit({ max, windowSeconds: 60, prefix, keyFn: defaultRateLimitKey });

const listProjectsRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/projects",
  tags: ["Projects"],
  summary: "List a workspace's projects",
  description: `Returns the projects the caller can see, in every status, ordered by position, with how many members and task groups each has. The list isn't paginated.

${WHAT_A_MEMBER_SEES}

**Who:** workspace members. **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(listProjectsResponseSchema, "The projects"),
    401: unauthorized,
    403: workspaceForbidden,
  },
});

const createProjectRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/projects",
  tags: ["Projects"],
  summary: "Create a project",
  description: `Creates a project at the end of the workspace's list, with the caller as its admin and three task groups: To Do, In Progress and Done. Done is the completion group.

- \`status\`: \`active\` unless you send another.
- \`budget\`: in cents.
- \`autoAssignCreator\`: assigns a new task to whoever creates it, unless they choose someone. \`false\` unless you send it.

**Webhook event:** \`project.created\`.

**Who:** ${WHO_CREATES_PROJECTS}. ${NEW_PROJECT_UNSEEN} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember(), requireProjectCreation()],
  request: { params: pathParams("workspaceId"), body: jsonBody(createProjectSchema) },
  responses: {
    201: jsonResponse(createProjectResponseSchema, "Project created"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "The caller isn't a member of the workspace, only owners and admins can create projects in it, or the token lacks the scope or the workspace"
    ),
  },
});

const getProjectRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}",
  tags: ["Projects"],
  summary: "Get a project",
  description: `Returns one project.

${READERS} **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(getProjectResponseSchema, "The project"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const updateProjectRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}",
  tags: ["Projects"],
  summary: "Update a project",
  description: `Changes the fields you send and keeps the rest. Unknown fields are ignored, and so are \`coverImageKey\` and \`coverUnsplash\`: the cover has its own endpoints.

- \`status\`: \`archived\` also deletes the project's own webhooks. Making it active again doesn't bring them back.
- \`budget\`: in cents.
- \`coverImagePosition\`: the vertical position of the cover image, 0 to 100.
- \`autoAssignCreator\`: assigns a new task to whoever creates it, unless they choose someone.

**Webhook events:** \`project.updated\`, plus \`project.archived\` when the project is archived. Archiving sends both only to the workspace's webhooks.

${ADMINS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId"), body: jsonBody(updateProjectSchema) },
  responses: {
    200: jsonResponse(updateProjectResponseSchema, "Project updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const deleteProjectRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}",
  tags: ["Projects"],
  summary: "Delete a project",
  description: `Permanently deletes the project with its tasks, task groups, labels, members, saved views and webhooks.

**Webhook event:** \`project.deleted\`, sent only to the workspace's webhooks, because the project's own are gone.

${ADMINS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Project deleted"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const getProjectFreshnessRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/freshness",
  tags: ["Projects"],
  summary: "Check whether a project changed",
  description: `Returns when the project, its tasks and its task groups last changed, so that a client can poll this and fetch only what changed.

Compare the whole \`freshness\` object with the previous one. Deleting a task or group changes no time, only \`taskCount\` or \`taskGroupCount\`. The times are in different units: \`project\` in milliseconds, \`tasks\` and \`taskGroups\` in seconds.

The reply can be 2 seconds old (\`Cache-Control: public, s-maxage=2\`).

${READERS} **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(projectFreshnessResponseSchema, "When each part last changed"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const exportProjectCsvRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/export/csv",
  tags: ["Projects"],
  summary: "Export a project's tasks as CSV",
  description: `Downloads every task in the project as a CSV file named after the project. Tasks are in board order: by task group, then by position.

The first row names the columns:

- \`title\` and \`group\`
- \`assignee_email\`: empty if unassigned
- \`due_date\`: \`YYYY-MM-DD\`, or empty
- \`priority\`
- \`labels\`: names in alphabetical order, separated by \`;\`
- \`completed\`: \`true\` or \`false\`
- \`cost\`: in whole currency units with two decimals, such as \`10.50\`, or empty

A title, group, email or list of labels that starts with \`=\`, \`+\`, \`-\`, \`@\`, a tab or a carriage return gets a \`'\` in front, so that a spreadsheet doesn't run it as a formula.

${READERS} **Token scope:** \`project:read\`. **Rate limit:** 30 requests per hour.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project"),
    rateLimit({
      max: 30,
      windowSeconds: 3600,
      prefix: "project-export-csv",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: { params: pathParams("projectId") },
  responses: {
    200: {
      description: "The tasks, as a CSV attachment",
      content: {
        "text/csv": {
          schema: { type: "string" },
          example: `title,group,assignee_email,due_date,priority,labels,completed,cost
Fix login bug,In Progress,alice@example.com,2026-06-20,high,backend;urgent,false,
Ship release,Done,,2026-06-12,medium,,true,150.00`,
        },
      },
    },
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    429: rateLimited,
  },
});

const reorderProjectRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/reorder",
  tags: ["Projects"],
  summary: "Move a project in the list",
  description: `Changes where the project appears in the workspace's list, for everyone. \`position\` is a fractional index that sorts between the \`position\` values of the new neighbours.

${READERS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId"), body: jsonBody(reorderProjectSchema) },
  responses: {
    200: jsonResponse(updateProjectResponseSchema, "Project moved"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const duplicateProjectRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/duplicate",
  tags: ["Projects"],
  summary: "Duplicate a project",
  description: `Creates an active project named after the original with " (copy)" added, at the end of the workspace's list. The caller becomes its admin.

The copy has the original's description, icon, budget, theme, \`autoAssignCreator\`, task groups and labels. Tasks, saved views, webhooks and the cover image aren't copied. A long name is shortened to fit 100 characters.

- \`includeMembers\`: \`true\` also copies the members with their roles. Anyone no longer in the workspace is left out and listed in \`skippedMemberIds\`.

**Webhook event:** \`project.created\`.

**Who:** project admins who may also create projects: ${WHO_CREATES_PROJECTS}. ${NEW_PROJECT_UNSEEN} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin"), requireProjectCreation()],
  request: { params: pathParams("projectId"), body: jsonBody(duplicateProjectSchema) },
  responses: {
    201: jsonResponse(duplicateProjectResponseSchema, "The copy"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "The caller isn't an admin of the project, only owners and admins can create projects in the workspace, or the token lacks the scope or the project"
    ),
    404: projectNotFound,
  },
});

const uploadProjectCoverRoute = createRoute({
  method: "put",
  path: "/projects/{projectId}/cover",
  tags: ["Projects"],
  summary: "Upload a project's cover image",
  description: `Stores an image and makes it the project's cover, in place of an uploaded or Unsplash cover. The previous image is deleted once the new one is saved; if saving fails, the previous one stays.

${ADMINS} **Token scope:** \`project:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(10, "project-cover-upload"),
  ],
  request: {
    params: pathParams("projectId"),
    body: fileUploadBody({ types: ALLOWED_IMAGE_TYPES, maxBytes: MAX_UPLOAD_SIZE }),
  },
  responses: {
    200: jsonResponse(uploadCoverResponseSchema, "Cover replaced"),
    400: refusal("No `file`, a type that isn't accepted, or a file that is too large"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    429: rateLimited,
    500: refusal("The image couldn't be saved. The previous cover is unchanged."),
    503: storageNotConfigured,
  },
});

const applyProjectUnsplashCoverRoute = createRoute({
  method: "put",
  path: "/projects/{projectId}/cover/unsplash",
  tags: ["Projects"],
  summary: "Use an Unsplash photo as a project's cover",
  description: `Makes an Unsplash photo the project's cover, in place of an uploaded or Unsplash cover. Send one of the \`results\` of \`GET /unsplash/search\` or \`GET /unsplash/curated\` as it is. The server reports the download to Unsplash, as its terms require.

${ADMINS} **Token scope:** \`project:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(10, "project-cover-unsplash"),
  ],
  request: { params: pathParams("projectId"), body: jsonBody(unsplashPhotoSchema) },
  responses: {
    200: jsonResponse(applyUnsplashCoverResponseSchema, "Cover replaced"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    429: rateLimited,
    500: refusal("The cover couldn't be saved. The previous cover is unchanged."),
    503: refusal(
      "Unsplash is not configured on this server, or the project has an uploaded cover to delete and file storage is not configured"
    ),
  },
});

const deleteProjectCoverRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/cover",
  tags: ["Projects"],
  summary: "Remove a project's cover image",
  description: `Removes the uploaded or Unsplash cover. The reply is the same if there was none.

${ADMINS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(okResponseSchema, "The project has no cover"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    503: refusal("The project has an uploaded cover to delete, and file storage is not configured"),
  },
});

const listMembersRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/members",
  tags: ["Project Members"],
  summary: "List a project's members",
  description: `Returns the people added to the project, with their role, name, email and picture. Workspace owners and admins can open every project, but are listed only if they were added to it. The list isn't paginated.

${READERS} **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(listProjectMembersResponseSchema, "The members"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const addMemberRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/members",
  tags: ["Project Members"],
  summary: "Add a project member",
  description: `Adds someone from the workspace to the project and notifies them. The reply doesn't include their name and email, unlike the member list.

**Webhook event:** \`project.member_added\`.

${ADMINS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId"), body: jsonBody(addProjectMemberSchema) },
  responses: {
    201: jsonResponse(projectMembershipResponseSchema, "Member added"),
    400: badRequest("Validation failed, or the user isn't a member of the workspace"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: refusal("The user is already a member of the project"),
  },
});

const updateMemberRoleRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/members/{userId}",
  tags: ["Project Members"],
  summary: "Change a project member's role",
  description: `Changes what a member may do in the project. Sending the role they already have changes nothing and sends no event. The reply doesn't include their name and email, unlike the member list.

**Webhook event:** \`project.member_role_changed\`.

${ADMINS} Nobody can change their own role. **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: {
    params: pathParams("projectId", "userId"),
    body: jsonBody(updateProjectMemberRoleSchema),
  },
  responses: {
    200: jsonResponse(projectMembershipResponseSchema, "The member with their role"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "The caller isn't an admin of the project or named themselves, or the token lacks the scope or the project"
    ),
    404: memberNotFound,
    409: refusal("Someone else changed the role at the same moment. Nothing was changed. Retry."),
  },
});

const removeMemberRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/members/{userId}",
  tags: ["Project Members"],
  summary: "Remove a project member",
  description: `Takes someone off the project. They stay in the workspace. An admin can remove themselves.

**Webhook event:** \`project.member_removed\`.

${ADMINS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId", "userId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Member removed"),
    401: unauthorized,
    403: forbidden,
    404: memberNotFound,
  },
});

const listLabelsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/labels",
  tags: ["Labels"],
  summary: "List a project's labels",
  description: `Returns the project's labels, ordered by name, with how many tasks have each. The list isn't paginated.

${READERS} **Token scope:** \`label:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(listLabelsResponseSchema, "The labels"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const listWorkspaceLabelsRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/labels",
  tags: ["Labels"],
  summary: "List label names across a workspace",
  description: `Returns the labels of every active project the caller can see, for filtering tasks across projects. Labels with the same name, ignoring case, are listed once, so an entry has only a \`name\` and a \`color\` and no id. If they differ, the reply has the first spelling and the first color in sort order. The list is ordered by name and isn't paginated.

${WHAT_A_MEMBER_SEES}

**Who:** workspace members. **Token scope:** \`label:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceMember()],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(listWorkspaceLabelsResponseSchema, "The label names and colors"),
    401: unauthorized,
    403: workspaceForbidden,
  },
});

const createLabelRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/labels",
  tags: ["Labels"],
  summary: "Create a label",
  description: `Adds a label to the project, which can have ${MAX_LABELS_PER_PROJECT}.

- \`id\`: an optional client-generated UUID that becomes the label's id.
- \`name\`: unique in the project, ignoring case. Spaces at either end are removed.
- \`color\`: a hex color such as \`#ef4444\`.

${EDITORS} **Token scope:** \`label:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin", "member")],
  request: { params: pathParams("projectId"), body: jsonBody(createLabelSchema) },
  responses: {
    201: jsonResponse(createLabelResponseSchema, "Label created"),
    400: badRequest(
      `Validation failed, or the project already has ${MAX_LABELS_PER_PROJECT} labels`
    ),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: refusal(
      "The project already has a label with this name, or the client-supplied `id` is taken (`code: id_conflict`)"
    ),
  },
});

const updateLabelRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/labels/{labelId}",
  tags: ["Labels"],
  summary: "Update a label",
  description: `Changes the label's name, color or both, on every task that has it. \`name\` is unique in the project, ignoring case, and \`color\` is a hex color such as \`#ef4444\`.

${EDITORS} **Token scope:** \`label:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin", "member")],
  request: { params: pathParams("projectId", "labelId"), body: jsonBody(updateLabelSchema) },
  responses: {
    200: jsonResponse(updateLabelResponseSchema, "Label updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: labelNotFound,
    409: labelNameTaken,
  },
});

const deleteLabelRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/labels/{labelId}",
  tags: ["Labels"],
  summary: "Delete a label",
  description: `Deletes the label and takes it off every task that has it.

${ADMINS} **Token scope:** \`label:write\`. There is no \`label:delete\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin")],
  request: { params: pathParams("projectId", "labelId") },
  responses: {
    200: jsonResponse(deleteLabelResponseSchema, "Label deleted"),
    401: unauthorized,
    403: forbidden,
    404: labelNotFound,
  },
});

const listProjectWebhooksRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/webhooks",
  tags: ["Webhooks"],
  summary: "List a project's webhooks",
  description: `Returns the webhooks that belong to this project. The workspace's own webhooks also send its events, and aren't listed here. ${LIST_WEBHOOKS_TEXT}

${ADMINS} **Token scope:** \`webhook:read\`. **Rate limit:** 60 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(60, "project-webhook-read"),
  ],
  request: { params: pathParams("projectId") },
  responses: {
    200: webhookList,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    429: rateLimited,
  },
});

const createProjectWebhookRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/webhooks",
  tags: ["Webhooks"],
  summary: "Create a webhook for a project",
  description: `Starts sending this project's events to a URL.

${CREATE_WEBHOOK_TEXT}

Only \`task.*\` and \`project.*\` events belong to a project; others are refused. \`projectId\` in the body is ignored.

${ADMINS} **Token scope:** \`webhook:write\`. **Rate limit:** 20 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(20, "project-webhook-write"),
    noStoreCacheControl(),
  ],
  request: { params: pathParams("projectId"), body: jsonBody(createWebhookSchema) },
  responses: {
    201: webhookCreated,
    400: projectWebhookRefused,
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: webhookLimitReached,
    429: rateLimited,
  },
});

const getProjectWebhookRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Get a project's webhook and its deliveries",
  description: `${GET_WEBHOOK_TEXT}

${ADMINS} **Token scope:** \`webhook:read\`. **Rate limit:** 60 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(60, "project-webhook-read"),
  ],
  request: { params: pathParams("projectId", "webhookId") },
  responses: {
    200: webhookWithDeliveries,
    401: unauthorized,
    403: forbidden,
    404: projectWebhookNotFound,
    429: rateLimited,
  },
});

const updateProjectWebhookRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Update a project's webhook",
  description: `${UPDATE_WEBHOOK_TEXT}

Only \`task.*\` and \`project.*\` events belong to a project; others are refused. \`projectId\` in the body is ignored: to move a webhook to another project, use the workspace's endpoint.

${ADMINS} **Token scope:** \`webhook:write\`. **Rate limit:** 20 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(20, "project-webhook-write"),
  ],
  request: { params: pathParams("projectId", "webhookId"), body: jsonBody(updateWebhookSchema) },
  responses: {
    200: webhookUpdated,
    400: projectWebhookRefused,
    401: unauthorized,
    403: forbidden,
    404: projectWebhookNotFound,
    429: rateLimited,
  },
});

const deleteProjectWebhookRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Delete a project's webhook",
  description: `${DELETE_WEBHOOK_TEXT}

${ADMINS} **Token scope:** \`webhook:write\`. **Rate limit:** 20 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(20, "project-webhook-write"),
  ],
  request: { params: pathParams("projectId", "webhookId") },
  responses: {
    204: webhookDeleted,
    401: unauthorized,
    403: forbidden,
    404: projectWebhookNotFound,
    429: rateLimited,
  },
});

const testProjectWebhookRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/webhooks/{webhookId}/test",
  tags: ["Webhooks"],
  summary: "Send a test event to a project's webhook",
  description: `${TEST_WEBHOOK_TEXT}

${ADMINS} **Token scope:** \`webhook:write\`. **Rate limit:** 5 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin"),
    perMinute(5, "project-webhook-test"),
  ],
  request: { params: pathParams("projectId", "webhookId") },
  responses: {
    200: webhookTested,
    401: unauthorized,
    403: forbidden,
    404: projectWebhookNotFound,
    429: rateLimited,
  },
});

const listSavedViewsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/views",
  tags: ["Saved Views"],
  summary: "List your saved views",
  description: `Returns the views the caller saved in this project, oldest first. A saved view is a private bookmark of a board's tab, filters and grouping. Nobody sees anyone else's, not even a project admin.

${READERS} **Token scope:** \`project:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId") },
  responses: {
    200: jsonResponse(listSavedViewsResponseSchema, "The caller's views"),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
  },
});

const createSavedViewRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/views",
  tags: ["Saved Views"],
  summary: "Save a view",
  description: `Saves a view that only the caller sees. Each person can have ${MAX_SAVED_VIEWS_PER_PROJECT_USER} in a project.

- \`id\`: an optional client-generated UUID that becomes the view's id.
${VIEW_FIELDS}

${READERS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId"), body: jsonBody(createSavedViewSchema) },
  responses: {
    201: jsonResponse(savedViewResponseSchema, "View saved"),
    400: badRequest(
      `Validation failed, or the caller already has ${MAX_SAVED_VIEWS_PER_PROJECT_USER} views in the project`
    ),
    401: unauthorized,
    403: forbidden,
    404: projectNotFound,
    409: refusal(
      "The caller already has a view with this name in the project, or the client-supplied `id` is taken (`code: id_conflict`)"
    ),
  },
});

const updateSavedViewRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/views/{viewId}",
  tags: ["Saved Views"],
  summary: "Update a saved view",
  description: `Renames one of the caller's own views, replaces its whole \`state\`, or both.

${VIEW_FIELDS}

${READERS} **Token scope:** \`project:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId", "viewId"), body: jsonBody(updateSavedViewSchema) },
  responses: {
    200: jsonResponse(savedViewResponseSchema, "View updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: viewNotFound,
    409: viewNameTaken,
  },
});

const deleteSavedViewRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/views/{viewId}",
  tags: ["Saved Views"],
  summary: "Delete a saved view",
  description: `Deletes one of the caller's own views.

${READERS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId", "viewId") },
  responses: {
    200: jsonResponse(deleteSavedViewResponseSchema, "View deleted"),
    401: unauthorized,
    403: forbidden,
    404: viewNotFound,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const projectReadScope = requireReadScopeForResource("project");
const projectWriteScope = requireWriteScopeForResource({ resource: "project", allowDelete: true });
const labelReadScope = requireReadScopeForResource("label");
const labelWriteScope = requireWriteScopeForResource({ resource: "label" });
const webhookReadScope = requireReadScopeForResource("webhook");
const webhookWriteScope = requireWriteScopeForResource({ resource: "webhook" });

app.use("/workspaces/:workspaceId/projects", projectReadScope, projectWriteScope);
app.use("/projects/:projectId", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/duplicate", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/reorder", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/freshness", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/cover", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/cover/unsplash", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/members", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/members/:userId", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/export/csv", projectReadScope);
app.use("/projects/:projectId/labels", labelReadScope, labelWriteScope);
app.use("/projects/:projectId/labels/:labelId", labelReadScope, labelWriteScope);
app.use("/workspaces/:workspaceId/labels", labelReadScope);
app.use("/projects/:projectId/webhooks", webhookReadScope, webhookWriteScope);
app.use("/projects/:projectId/webhooks/:webhookId", webhookReadScope, webhookWriteScope);
app.use("/projects/:projectId/webhooks/:webhookId/test", webhookReadScope, webhookWriteScope);
app.use("/projects/:projectId/views", projectReadScope, projectWriteScope);
app.use("/projects/:projectId/views/:viewId", projectReadScope, projectWriteScope);

registerRoute(app, listProjectsRoute, listProjects);
registerRoute(app, createProjectRoute, createProject);
registerRoute(app, getProjectRoute, getProject);
registerRoute(app, updateProjectRoute, updateProject);
registerRoute(app, deleteProjectRoute, deleteProject);
registerRoute(app, getProjectFreshnessRoute, getProjectFreshness);
registerRoute(app, exportProjectCsvRoute, exportProjectCsv);
registerRoute(app, reorderProjectRoute, reorderProject);
registerRoute(app, duplicateProjectRoute, duplicateProject);
registerRoute(app, uploadProjectCoverRoute, uploadProjectCover);
registerRoute(app, applyProjectUnsplashCoverRoute, applyProjectUnsplashCover);
registerRoute(app, deleteProjectCoverRoute, deleteProjectCover);

registerRoute(app, listMembersRoute, listMembers);
registerRoute(app, addMemberRoute, addMember);
registerRoute(app, updateMemberRoleRoute, updateMemberRole);
registerRoute(app, removeMemberRoute, removeMember);

registerRoute(app, listLabelsRoute, listLabels);
registerRoute(app, listWorkspaceLabelsRoute, listWorkspaceLabels);
registerRoute(app, createLabelRoute, createLabel);
registerRoute(app, updateLabelRoute, updateLabel);
registerRoute(app, deleteLabelRoute, deleteLabel);

registerRoute(app, listProjectWebhooksRoute, listProjectWebhooks);
registerRoute(app, createProjectWebhookRoute, createProjectWebhook);
registerRoute(app, getProjectWebhookRoute, getProjectWebhook);
registerRoute(app, updateProjectWebhookRoute, updateProjectWebhook);
registerRoute(app, deleteProjectWebhookRoute, deleteProjectWebhook);
registerRoute(app, testProjectWebhookRoute, testProjectWebhook);

registerRoute(app, listSavedViewsRoute, listSavedViews);
registerRoute(app, createSavedViewRoute, createSavedView);
registerRoute(app, updateSavedViewRoute, updateSavedView);
registerRoute(app, deleteSavedViewRoute, deleteSavedView);

export default app;
