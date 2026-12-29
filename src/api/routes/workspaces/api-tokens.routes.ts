import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";

import { TOKEN_SCOPES } from "../../../shared/constants/token-scopes";
import { createApiTokenSchema } from "../../../shared/schemas/api-token";
import {
  createApiTokenResponseSchema,
  getApiTokenResponseSchema,
  listApiTokensResponseSchema,
  revokeApiTokenResponseSchema,
  rotateApiTokenResponseSchema,
} from "../../../shared/schemas/responses/api-tokens";
import type { AppEnv } from "../../env";
import {
  rejectPatAuth,
  requireWorkspaceMember,
  requireWorkspaceRole,
} from "../../middleware/authorize";
import { noStoreCacheControl } from "../../middleware/cache-control";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  jsonBody,
  jsonResponse,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  sessionOnly,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import {
  createApiToken,
  getApiToken,
  listApiTokens,
  listApiTokensQuerySchema,
  revokeApiToken,
  rotateApiToken,
} from "./api-tokens.handlers";

const SESSION_AND_LIMIT =
  "API tokens are refused, whatever their scopes, so a leaked token can't make or find others. **Rate limit:** 20 requests per minute, counted over all the API token routes together.";

const notAMember = refusal(
  "The caller isn't a member of the workspace, or the request used an API token"
);

const notAnAdmin = refusal(
  "The caller isn't an owner or admin of the workspace, or the request used an API token"
);

const tokenNotFound = refusal(
  "No such token in this workspace, or it is someone else's and the caller isn't an owner or admin. The reply doesn't say which."
);

const tokenMgmtRateLimit = rateLimit({
  max: 20,
  windowSeconds: 60,
  prefix: "api-token-mgmt",
  keyFn: defaultRateLimitKey,
});

function tokenRouteMiddleware(access: MiddlewareHandler<AppEnv>) {
  return [requireAuth, rejectPatAuth(), access, tokenMgmtRateLimit, noStoreCacheControl()];
}

const memberMiddleware = tokenRouteMiddleware(requireWorkspaceMember());

const adminMiddleware = tokenRouteMiddleware(requireWorkspaceRole("owner", "admin"));

const listApiTokensRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/api-tokens",
  tags: ["API Tokens"],
  summary: "List API tokens",
  description: `Returns the caller's tokens for this workspace. Owners and admins get everyone's. The secrets are never included.

Revoked tokens are kept, so that past changes can still be traced to them, but are listed only with \`includeRevoked=true\`.

**Who:** workspace members in any role, signed in. ${SESSION_AND_LIMIT}`,
  security: sessionOnly,
  middleware: memberMiddleware,
  request: {
    params: pathParams("workspaceId"),
    query: listApiTokensQuerySchema.extend({
      includeRevoked: listApiTokensQuerySchema.shape.includeRevoked.describe(
        "`true` also returns revoked tokens. Defaults to `false`."
      ),
    }),
  },
  responses: {
    200: jsonResponse(listApiTokensResponseSchema, "The tokens the caller may see"),
    400: validationFailed,
    401: unauthorized,
    403: notAMember,
    429: rateLimited,
  },
});

const createApiTokenRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/api-tokens",
  tags: ["API Tokens"],
  summary: "Create an API token",
  description: `Creates a token that acts as the caller in this workspace, and emails the caller that it was created. \`token.plaintext\` is the secret, and this reply is the only place it appears.

A token never allows more than its owner's role does. It ends for good if its owner is removed from the workspace.

**Scopes:** ${TOKEN_SCOPES.map((scope) => `\`${scope}\``).join(", ")}. \`read:*\` includes every \`:read\` scope and \`write:*\` every \`:write\` scope. Neither includes the other, or \`project:delete\` or \`task:delete\`.

**A token limited to some projects** (\`projectScope: "selected"\`) reads and changes only the projects in \`projectIds\`. As far as its scopes allow, it can still:

- read and change what belongs to the workspace rather than to a project: settings, members' roles, teams and invitations
- create and import projects, which it can't open afterwards
- see from \`GET /workspaces/{workspaceId}/freshness\` how many projects and tasks the workspace has and when they last changed

It can't delete or export the workspace, remove a member from it, or manage webhooks that cover the whole workspace.

**Who:** workspace owners and admins, signed in. ${SESSION_AND_LIMIT}`,
  security: sessionOnly,
  middleware: adminMiddleware,
  request: { params: pathParams("workspaceId"), body: jsonBody(createApiTokenSchema) },
  responses: {
    201: jsonResponse(createApiTokenResponseSchema, "Token created. Store `token.plaintext` now."),
    400: badRequest(
      "The body is invalid, a scope is unknown or listed twice, or `projectScope` is `selected` and `projectIds` is empty or names a project that isn't in this workspace"
    ),
    401: unauthorized,
    403: notAnAdmin,
    429: rateLimited,
  },
});

const getApiTokenRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/api-tokens/{tokenId}",
  tags: ["API Tokens"],
  summary: "Get an API token",
  description: `Returns one token, revoked or not, without its secret.

**Who:** the token's owner, and workspace owners and admins, signed in. ${SESSION_AND_LIMIT}`,
  security: sessionOnly,
  middleware: memberMiddleware,
  request: { params: pathParams("workspaceId", "tokenId") },
  responses: {
    200: jsonResponse(getApiTokenResponseSchema, "The token"),
    401: unauthorized,
    403: notAMember,
    404: tokenNotFound,
    429: rateLimited,
  },
});

const rotateApiTokenRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/api-tokens/{tokenId}/rotate",
  tags: ["API Tokens"],
  summary: "Rotate an API token",
  description: `Creates a replacement with a new secret and the same scopes, projects and \`expiresAt\`, and emails the caller. The old token keeps working for seven days, so there is time to switch.

The expiry date doesn't move, so a token that has expired can't be rotated. Create a new one instead.

**Who:** the token's owner, who must still be an owner or admin of the workspace, signed in. Nobody can rotate someone else's token, because the reply holds the new secret. ${SESSION_AND_LIMIT}`,
  security: sessionOnly,
  middleware: adminMiddleware,
  request: { params: pathParams("workspaceId", "tokenId") },
  responses: {
    201: jsonResponse(
      rotateApiTokenResponseSchema,
      "The replacement. Store `token.plaintext` now: it can't be retrieved again."
    ),
    401: unauthorized,
    403: refusal(
      "The token is someone else's, the caller isn't an owner or admin of the workspace, or the request used an API token"
    ),
    404: refusal("No such token in this workspace"),
    409: refusal("The token is revoked or expired, or was already rotated"),
    429: rateLimited,
  },
});

const revokeApiTokenRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/api-tokens/{tokenId}",
  tags: ["API Tokens"],
  summary: "Revoke an API token",
  description: `Stops the token at once and for good, and emails its owner. The token stays in the records as revoked. Revoking it again changes nothing and succeeds.

**Who:** the token's owner, and workspace owners and admins, signed in. ${SESSION_AND_LIMIT}`,
  security: sessionOnly,
  middleware: memberMiddleware,
  request: { params: pathParams("workspaceId", "tokenId") },
  responses: {
    200: jsonResponse(revokeApiTokenResponseSchema, "The token is revoked"),
    401: unauthorized,
    403: notAMember,
    404: tokenNotFound,
    429: rateLimited,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, listApiTokensRoute, listApiTokens);
registerRoute(app, createApiTokenRoute, createApiToken);
registerRoute(app, getApiTokenRoute, getApiToken);
registerRoute(app, rotateApiTokenRoute, rotateApiToken);
registerRoute(app, revokeApiTokenRoute, revokeApiToken);

export default app;
