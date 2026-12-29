import { z } from "@hono/zod-openapi";

import { WORKSPACE_ROLES } from "../../types/roles";
import { isoTimestamp } from "./fields";

const invitedRole = z.enum(WORKSPACE_ROLES).exclude(["owner"]).openapi({
  description: "The workspace role the invited person gets on accepting.",
});

const expiresAt = isoTimestamp.openapi({
  description: "Seven days after the invitation was created. It can't be accepted after this.",
});

const invitationSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    email: z.string().openapi({
      description:
        "The invited address as stored: trimmed and in lower case, so it can differ from what was sent.",
      example: "alice@example.com",
    }),
    role: invitedRole,
    invitedBy: z.string().nullable().openapi({
      description: "User ID of whoever sent it. Null once their account is deleted.",
    }),
    status: z.literal("pending"),
    expiresAt,
    acceptedAt: isoTimestamp.nullable().openapi({ description: "Null while it is pending." }),
    createdAt: isoTimestamp,
  })
  .openapi("Invitation");

export const createInvitationResponseSchema = z
  .object({ invitation: invitationSchema })
  .openapi("CreateInvitationResponse");

export const listInvitationsResponseSchema = z
  .object({ invitations: z.array(invitationSchema) })
  .openapi("ListInvitationsResponse");

export const invitationLinkResponseSchema = z
  .object({
    url: z.string().openapi({
      description: "The page where the invited person accepts. Treat it as a password.",
      example: "https://cadence.example.com/invite/9b2f6c1e-3d4a-4f5b-8c7d-1e2f3a4b5c6d",
    }),
    expiresAt,
  })
  .openapi("InvitationLinkResponse");

const receivedInvitationSchema = z.object({
  id: z.string(),
  role: invitedRole,
  expiresAt,
  workspace: z.object({ id: z.string(), name: z.string() }).nullable(),
  invitedBy: z
    .object({ id: z.string(), name: z.string(), email: z.string() })
    .nullable()
    .openapi({ description: "Whoever sent it. Null once their account is deleted." }),
});

export const listMyInvitationsResponseSchema = z
  .object({
    invitations: z.array(
      receivedInvitationSchema.extend({ createdAt: isoTimestamp }).openapi("MyInvitation")
    ),
  })
  .openapi("ListMyInvitationsResponse");

export const getInvitationResponseSchema = z
  .object({
    invitation: receivedInvitationSchema
      .extend({ email: z.string().openapi({ description: "The address it was sent to." }) })
      .openapi("InvitationPreview"),
  })
  .openapi("GetInvitationResponse");

export const acceptInvitationResponseSchema = z
  .object({
    ok: z.literal(true),
    workspaceId: z.string().openapi({ description: "The workspace the caller has joined." }),
  })
  .openapi("AcceptInvitationResponse");
