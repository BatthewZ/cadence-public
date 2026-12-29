import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { webhookPayloadEnvelopeSchema } from "../../../shared/schemas/responses/webhooks";
import { createWebhookSchema, updateWebhookSchema } from "../../../shared/schemas/webhook";
import type { AppEnv } from "../../env";
import {
  requireReadScopeForResource,
  requireWorkspaceRole,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { noStoreCacheControl } from "../../middleware/cache-control";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  jsonBody,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
} from "../openapi-helpers";
import {
  createWebhook,
  deleteWebhook,
  getWebhook,
  listWebhooks,
  testWebhook,
  updateWebhook,
} from "./webhooks.handlers";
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
  webhookNotFound,
  webhookTested,
  webhookUpdated,
  webhookWithDeliveries,
} from "./webhooks.routes.docs";

const WHO = "**Who:** workspace owners and admins.";
const READ_SCOPE = "**Token scope:** `webhook:read`.";
const WRITE_SCOPE = "**Token scope:** `webhook:write`.";
const READ_LIMIT =
  "**Rate limit:** 60 requests per minute, shared by listing and getting webhooks.";
const WRITE_LIMIT =
  "**Rate limit:** 20 requests per minute, shared by creating, updating and deleting webhooks.";
const ONLY_THE_TOKENS_PROJECTS =
  "A token limited to selected projects is refused unless the webhook belongs to one of them.";
const PROJECT_EVENTS_ONLY =
  "A project's webhook can't have `workspace.*` or `invitation.*` events, which belong to no project.";

const forbidden = refusal(
  "The caller isn't an owner or admin of the workspace, or the token lacks the scope, the workspace or the webhook's project"
);

const webhookRefused = badRequest(
  "Validation failed, the `url` isn't allowed, `projectId` isn't a project in this workspace, or a project's webhook would have workspace or invitation events"
);

const baseAuth = [requireAuth, requireWorkspaceRole("owner", "admin")];
const readMiddleware = [
  ...baseAuth,
  rateLimit({ max: 60, windowSeconds: 60, prefix: "webhook-read", keyFn: defaultRateLimitKey }),
];
const writeMiddleware = [
  ...baseAuth,
  rateLimit({ max: 20, windowSeconds: 60, prefix: "webhook-write", keyFn: defaultRateLimitKey }),
];
const testMiddleware = [
  ...baseAuth,
  rateLimit({ max: 5, windowSeconds: 60, prefix: "webhook-test", keyFn: defaultRateLimitKey }),
];

const createWebhookRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/webhooks",
  tags: ["Webhooks"],
  summary: "Create a webhook",
  description: `Starts sending events to a URL, from the whole workspace or, with \`projectId\`, from one project.

${CREATE_WEBHOOK_TEXT}

${PROJECT_EVENTS_ONLY}

${WHO} ${ONLY_THE_TOKENS_PROJECTS} ${WRITE_SCOPE} ${WRITE_LIMIT}`,
  security: tokenOrSession,
  middleware: [...writeMiddleware, noStoreCacheControl()],
  request: { params: pathParams("workspaceId"), body: jsonBody(createWebhookSchema) },
  responses: {
    201: webhookCreated,
    400: webhookRefused,
    401: unauthorized,
    403: forbidden,
    409: webhookLimitReached,
    429: rateLimited,
  },
});

const listWebhooksRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/webhooks",
  tags: ["Webhooks"],
  summary: "List a workspace's webhooks",
  description: `Returns the workspace's webhooks, including those of its projects. ${LIST_WEBHOOKS_TEXT}

${WHO} A token limited to selected projects gets only those projects' webhooks. ${READ_SCOPE} ${READ_LIMIT}`,
  security: tokenOrSession,
  middleware: readMiddleware,
  request: { params: pathParams("workspaceId") },
  responses: { 200: webhookList, 401: unauthorized, 403: forbidden, 429: rateLimited },
});

const getWebhookRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Get a webhook and its deliveries",
  description: `${GET_WEBHOOK_TEXT}

${WHO} ${ONLY_THE_TOKENS_PROJECTS} ${READ_SCOPE} ${READ_LIMIT}`,
  security: tokenOrSession,
  middleware: readMiddleware,
  request: { params: pathParams("workspaceId", "webhookId") },
  responses: {
    200: webhookWithDeliveries,
    401: unauthorized,
    403: forbidden,
    404: webhookNotFound,
    429: rateLimited,
  },
});

const updateWebhookRoute = createRoute({
  method: "patch",
  path: "/workspaces/{workspaceId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Update a webhook",
  description: `${UPDATE_WEBHOOK_TEXT}
- \`projectId\`: limits the webhook to one project's events, or \`null\` for the whole workspace's.

${PROJECT_EVENTS_ONLY}

${WHO} A token limited to selected projects is refused unless the webhook belongs to one of them, before and after the change. ${WRITE_SCOPE} ${WRITE_LIMIT}`,
  security: tokenOrSession,
  middleware: writeMiddleware,
  request: {
    params: pathParams("workspaceId", "webhookId"),
    body: jsonBody(updateWebhookSchema),
  },
  responses: {
    200: webhookUpdated,
    400: webhookRefused,
    401: unauthorized,
    403: forbidden,
    404: webhookNotFound,
    429: rateLimited,
  },
});

const deleteWebhookRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/webhooks/{webhookId}",
  tags: ["Webhooks"],
  summary: "Delete a webhook",
  description: `${DELETE_WEBHOOK_TEXT}

${WHO} ${ONLY_THE_TOKENS_PROJECTS} ${WRITE_SCOPE} ${WRITE_LIMIT}`,
  security: tokenOrSession,
  middleware: writeMiddleware,
  request: { params: pathParams("workspaceId", "webhookId") },
  responses: {
    204: webhookDeleted,
    401: unauthorized,
    403: forbidden,
    404: webhookNotFound,
    429: rateLimited,
  },
});

const testWebhookRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/webhooks/{webhookId}/test",
  tags: ["Webhooks"],
  summary: "Send a test event",
  description: `${TEST_WEBHOOK_TEXT}

${WHO} ${ONLY_THE_TOKENS_PROJECTS} ${WRITE_SCOPE} **Rate limit:** 5 requests per minute.`,
  security: tokenOrSession,
  middleware: testMiddleware,
  request: { params: pathParams("workspaceId", "webhookId") },
  responses: {
    200: webhookTested,
    401: unauthorized,
    403: forbidden,
    404: webhookNotFound,
    429: rateLimited,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const webhookReadScope = requireReadScopeForResource("webhook");
const webhookWriteScope = requireWriteScopeForResource({ resource: "webhook" });

app.use("/workspaces/:workspaceId/webhooks", webhookReadScope, webhookWriteScope);
app.use("/workspaces/:workspaceId/webhooks/:webhookId", webhookReadScope, webhookWriteScope);
app.use("/workspaces/:workspaceId/webhooks/:webhookId/test", webhookReadScope, webhookWriteScope);

registerRoute(app, createWebhookRoute, createWebhook);
registerRoute(app, listWebhooksRoute, listWebhooks);
registerRoute(app, getWebhookRoute, getWebhook);
registerRoute(app, updateWebhookRoute, updateWebhook);
registerRoute(app, deleteWebhookRoute, deleteWebhook);
registerRoute(app, testWebhookRoute, testWebhook);

app.openAPIRegistry.register("WebhookPayloadEnvelope", webhookPayloadEnvelopeSchema);

export default app;
