import { z } from "zod";

import { WORKSPACE_ROLES } from "../types/roles";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const createInvitationSchema = z.object({
  email: z.string().trim().email().transform(normalizeEmail),
  role: z
    .enum(WORKSPACE_ROLES)
    .exclude(["owner"], { error: "Role must be admin or member" })
    .optional()
    .describe("The role they get on accepting. `member` if you leave it out."),
});

export const acceptInvitationSchema = z
  .object({
    token: z.string().min(1, "Token is required").optional().meta({
      description: "The last part of the invitation link",
      example: "9b2f6c1e-3d4a-4f5b-8c7d-1e2f3a4b5c6d",
    }),
    invitationId: z
      .string()
      .min(1, "Invitation id is required")
      .optional()
      .describe("The `id` from `GET /invitations/pending`"),
  })
  .refine((value) => (value.token === undefined) !== (value.invitationId === undefined), {
    message: "Provide exactly one of token or invitationId",
  });

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
