import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import { acceptInvitationSchema, createInvitationSchema } from "../../../shared/schemas/invitation";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  acceptInvitationResponseSchema,
  createInvitationResponseSchema,
  getInvitationResponseSchema,
  invitationLinkResponseSchema,
  listInvitationsResponseSchema,
  listMyInvitationsResponseSchema,
} from "../../../shared/schemas/responses/invitations";
import type { AppEnv } from "../../env";
import {
  rejectPatAuth,
  requireWorkspaceRole,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  idParam,
  jsonBody,
  jsonResponse,
  noAuth,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  sessionOnly,
  tokenOrSession,
  unauthorized,
} from "../openapi-helpers";
import {
  acceptInvitation,
  createInvitation,
  getInvitation,
  getInvitationLink,
  listInvitations,
  listMyPendingInvitations,
  revokeInvitation,
} from "./invitations.handlers";

const workspaceInvitation = pathParams("workspaceId").extend(idParam("Invitation ID"));

const invitationNotFound = refusal("No such invitation in this workspace");

const createInvitationRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/invitations",
  tags: ["Invitations"],
  summary: "Invite someone to a workspace",
  description: `Creates an invitation that lasts seven days and emails the person a link to accept it. If they already have an account, they also get a notification in the app.

The email goes out after the reply, so a failure to send it isn't reported here. \`GET /workspaces/{workspaceId}/invitations/{id}/link\` gives you the link to pass on yourself. No other reply holds it.

The address is trimmed and put in lower case before it is stored or compared.

An address can have one live invitation per workspace. Inviting it again replaces one that has expired.

**Webhook event:** \`invitation.created\`.

**Who:** workspace owners and admins. Only the owner may invite someone as an \`admin\`. **Token scope:** \`invitation:write\`. A token limited to some projects may do this too, though an admin it invites can open every project in the workspace. **Rate limit:** 20 requests per hour.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireWorkspaceRole("owner", "admin"),
    rateLimit({
      max: 20,
      windowSeconds: 3600,
      prefix: "invitation-create",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: {
    params: pathParams("workspaceId"),
    body: jsonBody(createInvitationSchema),
  },
  responses: {
    201: jsonResponse(createInvitationResponseSchema, "Invitation created"),
    400: badRequest(
      "The body is invalid, the person is already a member, or the address already has a live invitation"
    ),
    401: unauthorized,
    403: refusal(
      "The caller isn't an owner or admin of the workspace, an admin tried to invite an admin, or the token lacks the scope or belongs to another workspace"
    ),
    429: rateLimited,
  },
});

const listInvitationsRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/invitations",
  tags: ["Invitations"],
  summary: "List a workspace's pending invitations",
  description: `Returns the invitations nobody has accepted or revoked, in no particular order. An expired one stays in the list until the person is invited again, or for seven days: compare \`expiresAt\` with the current time.

**Who:** workspace owners and admins. **Token scope:** none, because there is no \`invitation:read\`: any token of an owner or admin may call this, including one limited to some projects.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(listInvitationsResponseSchema, "The pending invitations"),
    401: unauthorized,
    403: refusal(
      "The caller isn't an owner or admin of the workspace, or the token belongs to another workspace"
    ),
  },
});

const getInvitationLinkRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/invitations/{id}/link",
  tags: ["Invitations"],
  summary: "Get the link of an invitation",
  description: `Returns the link the invitation email holds, for when the email didn't arrive or the server can't send any. Only the invited address can accept with it.

**Who:** workspace owners and admins, signed in. API tokens are refused, because the link is itself a credential.`,
  security: sessionOnly,
  middleware: [
    requireAuth,
    rejectPatAuth("API tokens cannot retrieve invitation links"),
    requireWorkspaceRole("owner", "admin"),
  ],
  request: { params: workspaceInvitation },
  responses: {
    200: jsonResponse(invitationLinkResponseSchema, "The link, and when it stops working"),
    400: refusal("The invitation was accepted or revoked, or has expired"),
    401: unauthorized,
    403: refusal(
      "The caller isn't an owner or admin of the workspace, or the request used an API token"
    ),
    404: invitationNotFound,
  },
});

const revokeInvitationRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/invitations/{id}",
  tags: ["Invitations"],
  summary: "Revoke an invitation",
  description: `Marks the invitation revoked, so its link stops working and the address can be invited again.

An invitation that was already accepted or revoked gives the same reply. Revoking an accepted one doesn't remove the person: use \`DELETE /workspaces/{workspaceId}/members/{userId}\`.

**Webhook event:** \`invitation.revoked\`, each time.

**Who:** workspace owners and admins. **Token scope:** \`invitation:write\`. A token limited to some projects may do this too, because invitations belong to the workspace.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireWorkspaceRole("owner", "admin")],
  request: { params: workspaceInvitation },
  responses: {
    200: jsonResponse(okResponseSchema, "Invitation revoked"),
    401: unauthorized,
    403: refusal(
      "The caller isn't an owner or admin of the workspace, or the token lacks the scope or belongs to another workspace"
    ),
    404: invitationNotFound,
  },
});

const listMyPendingInvitationsRoute = createRoute({
  method: "get",
  path: "/invitations/pending",
  tags: ["Invitations"],
  summary: "List your own pending invitations",
  description: `Returns the invitations sent to the caller's email address that can still be accepted, from every workspace. Accept one by sending its \`id\` as \`invitationId\` to \`POST /invitations/accept\`.

**Who:** anyone signed in, for their own address. API tokens are refused.`,
  security: sessionOnly,
  middleware: [requireAuth, rejectPatAuth("API tokens cannot list invitations")],
  responses: {
    200: jsonResponse(listMyInvitationsResponseSchema, "Invitations the caller can accept"),
    401: unauthorized,
    403: refusal("The request used an API token"),
  },
});

const getInvitationRoute = createRoute({
  method: "get",
  path: "/invitations/{token}",
  tags: ["Invitations"],
  summary: "Look up an invitation by its token",
  description: `Returns what the page behind an invitation link shows before the person signs in: the workspace, who sent it, the invited address and the role.

**Who:** anyone who has the token. It is the last part of the invitation link and works like a password, so don't share the address of this request. No sign-in is needed. **Rate limit:** 10 requests per minute for each IP address.`,
  security: noAuth,
  "x-credential-in-path": true,
  middleware: [rateLimit({ max: 10, windowSeconds: 60, prefix: "invitation-lookup" })],
  request: {
    params: z.object({
      token: z.string().openapi({
        param: { name: "token", in: "path" },
        description: "The token from the invitation link",
      }),
    }),
  },
  responses: {
    200: jsonResponse(getInvitationResponseSchema, "The invitation"),
    400: refusal("The invitation was accepted or revoked, or has expired"),
    404: refusal("No invitation has this token"),
    429: rateLimited,
  },
});

const acceptInvitationRoute = createRoute({
  method: "post",
  path: "/invitations/accept",
  tags: ["Invitations"],
  summary: "Accept an invitation",
  description: `Makes the caller a member of the workspace with the invited role, and uses the invitation up.

Send exactly one of \`token\`, from the invitation link, or \`invitationId\`, from \`GET /invitations/pending\`. Both are checked the same way: knowing the token isn't enough without the invited address.

A refusal changes nothing, so an invitation that is still pending can be used later.

**Webhook events:** \`invitation.accepted\` and \`workspace.member_joined\`.

**Who:** the signed-in person whose email address was invited. Upper and lower case don't matter. API tokens are refused, because joining gives lasting access. **Rate limit:** 10 requests per minute.`,
  security: sessionOnly,
  middleware: [
    requireAuth,
    rejectPatAuth("API tokens cannot accept invitations"),
    rateLimit({
      max: 10,
      windowSeconds: 60,
      prefix: "invitation-accept",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: { body: jsonBody(acceptInvitationSchema) },
  responses: {
    200: jsonResponse(acceptInvitationResponseSchema, "Joined the workspace"),
    400: badRequest(
      "The body holds both or neither of `token` and `invitationId`, the invitation has expired, or the caller is already a member"
    ),
    401: unauthorized,
    403: refusal("The invitation was sent to another address, or the request used an API token"),
    404: refusal("No such invitation"),
    409: refusal(
      "The invitation was already accepted or revoked, even if only a moment before this request"
    ),
    429: rateLimited,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const invitationWriteScope = requireWriteScopeForResource({ resource: "invitation" });

app.use("/workspaces/:workspaceId/invitations", invitationWriteScope);
app.use("/workspaces/:workspaceId/invitations/:id", invitationWriteScope);
app.use("/workspaces/:workspaceId/invitations/:id/link", invitationWriteScope);

registerRoute(app, createInvitationRoute, createInvitation);
registerRoute(app, listInvitationsRoute, listInvitations);
registerRoute(app, getInvitationLinkRoute, getInvitationLink);
registerRoute(app, revokeInvitationRoute, revokeInvitation);
registerRoute(app, listMyPendingInvitationsRoute, listMyPendingInvitations);
registerRoute(app, getInvitationRoute, getInvitation);
registerRoute(app, acceptInvitationRoute, acceptInvitation);

export default app;
