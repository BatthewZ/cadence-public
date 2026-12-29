import { and, eq, exists, gt, lte, sql } from "drizzle-orm";
import type { Context } from "hono";

import { user as userTable } from "../../../db/schema/auth";
import { invitation } from "../../../db/schema/invitation";
import { workspace, workspaceMember } from "../../../db/schema/workspace";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  normalizeEmail,
} from "../../../shared/schemas/invitation";
import type { AppBindings, AppEnv } from "../../env";
import { deferWork } from "../../lib/defer";
import { createEmailService } from "../../lib/email";
import { resolveEmailFrom } from "../../lib/email/from";
import { workspaceInvitationEmail } from "../../lib/email/templates/workspace-invitation";
import { errorResponse, throwWithContext } from "../../lib/error-response";
import { logError } from "../../lib/log-path";
import { createNotification } from "../../lib/notifications";
import { requireParam, requireParams } from "../../lib/params";
import { validJson } from "../../lib/validated";
import {
  buildInvitationEventData,
  buildMemberEventData,
  dispatchWebhook,
} from "../../lib/webhook-payloads";
import { mayGrantAdmin } from "../../lib/workspace-roles";

const INVITATION_PUBLIC_COLUMNS = {
  id: invitation.id,
  workspaceId: invitation.workspaceId,
  email: invitation.email,
  role: invitation.role,
  invitedBy: invitation.invitedBy,
  status: invitation.status,
  expiresAt: invitation.expiresAt,
  acceptedAt: invitation.acceptedAt,
  createdAt: invitation.createdAt,
} as const;

function toPublicInvitation(
  row: typeof invitation.$inferSelect
): Omit<typeof invitation.$inferSelect, "token"> {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    email: row.email,
    role: row.role,
    invitedBy: row.invitedBy,
    status: row.status,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
  };
}

export function buildInviteUrl(env: Pick<AppBindings, "BETTER_AUTH_URL">, token: string): string {
  const baseUrl = env.BETTER_AUTH_URL?.replace(/\/+$/, "") ?? "";
  return `${baseUrl}/invite/${token}`;
}

async function sendInvitationEmail(
  c: Context<AppEnv>,
  args: {
    invitationId: string;
    workspaceId: string;
    recipientEmail: string;
    workspaceName: string;
    inviterName: string;
    role: string;
    token: string;
  }
): Promise<void> {
  try {
    const env = c.env;
    const emailService = createEmailService({
      RESEND_API_KEY: env.RESEND_API_KEY,
      EMAIL_FROM: env.EMAIL_FROM,
    });
    const { subject, html, text } = workspaceInvitationEmail({
      workspaceName: args.workspaceName,
      inviterName: args.inviterName,
      role: args.role,
      url: buildInviteUrl(env, args.token),
    });
    await emailService.send({
      to: args.recipientEmail,
      from: resolveEmailFrom(env),
      subject,
      html,
      text,
    });
  } catch (error) {
    logError(
      "Failed to send invitation email",
      {
        handler: "createInvitation",
        op: "sendInvitationEmail",
        workspaceId: args.workspaceId,
        invitationId: args.invitationId,
      },
      error,
      c
    );
  }
}

export async function createInvitation(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");
  const body = validJson(c, createInvitationSchema);

  const now = new Date();
  const pendingForAddress = and(
    eq(invitation.workspaceId, workspaceId),
    eq(invitation.email, body.email),
    eq(invitation.status, "pending")
  );
  const [userResult, invitationResult, actorResult] = await db.batch([
    db.select().from(userTable).where(eq(userTable.email, body.email)).limit(1),
    db
      .select()
      .from(invitation)
      .where(and(pendingForAddress, gt(invitation.expiresAt, now)))
      .limit(1),
    db
      .select({ role: workspaceMember.role })
      .from(workspaceMember)
      .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, user.id)))
      .limit(1),
  ] as const);

  const [existingUser] = userResult;
  const [existingInvitation] = invitationResult;
  const [actorMembership] = actorResult;

  if (body.role === "admin" && !mayGrantAdmin(actorMembership)) {
    return errorResponse(c, "Only the workspace owner can invite someone as an admin", 403);
  }

  if (existingUser) {
    const [existingMember] = await db
      .select()
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, existingUser.id)
        )
      )
      .limit(1);

    if (existingMember) {
      return errorResponse(c, "User is already a member of this workspace", 400);
    }
  }

  if (existingInvitation) {
    return errorResponse(c, "A pending invitation already exists for this email", 400);
  }

  const id = crypto.randomUUID();
  const token = crypto.randomUUID();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [, [created]] = await db.batch([
    db.delete(invitation).where(and(pendingForAddress, lte(invitation.expiresAt, now))),
    db
      .insert(invitation)
      .values({
        id,
        workspaceId,
        email: body.email,
        role: body.role ?? "member",
        invitedBy: user.id,
        token,
        status: "pending",
        expiresAt,
        createdAt: now,
      })
      .returning(),
  ]);

  const recipientId = existingUser?.id ?? null;
  deferWork(c, async () => {
    const [ws] = await db
      .select({ name: workspace.name })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .limit(1);

    await sendInvitationEmail(c, {
      invitationId: id,
      workspaceId,
      recipientEmail: body.email,
      workspaceName: ws?.name ?? "a workspace",
      inviterName: user.name || user.email,
      role: body.role ?? "member",
      token,
    });

    if (recipientId) {
      await createNotification(db, {
        userId: recipientId,
        type: "invitation_received",
        title: ws
          ? `You've been invited to join workspace "${ws.name}"`
          : `You've been invited to join a workspace`,
        actorId: user.id,
        workspaceId,
        invitationId: id,
      });
    }
  });

  dispatchWebhook(c, { workspaceId }, [
    { event: "invitation.created", data: buildInvitationEventData(created) },
  ]);

  return c.json({ invitation: toPublicInvitation(created) }, 201);
}

export async function listInvitations(c: Context<AppEnv>) {
  const db = c.get("db");
  const workspaceId = requireParam(c, "workspaceId");

  const invitations = await db
    .select(INVITATION_PUBLIC_COLUMNS)
    .from(invitation)
    .where(and(eq(invitation.workspaceId, workspaceId), eq(invitation.status, "pending")));

  return c.json({ invitations });
}

export async function getInvitationLink(c: Context<AppEnv>) {
  const db = c.get("db");
  const { workspaceId, id } = requireParams(c, "workspaceId", "id");

  const [inv] = await db
    .select({ token: invitation.token, status: invitation.status, expiresAt: invitation.expiresAt })
    .from(invitation)
    .where(and(eq(invitation.id, id), eq(invitation.workspaceId, workspaceId)))
    .limit(1);

  if (!inv) {
    return errorResponse(c, "Invitation not found", 404);
  }

  if (inv.status !== "pending") {
    return errorResponse(c, `Invitation is ${inv.status}`, 400);
  }

  if (inv.expiresAt < new Date()) {
    return errorResponse(c, "Invitation has expired", 400);
  }

  return c.json({ url: buildInviteUrl(c.env, inv.token), expiresAt: inv.expiresAt });
}

export async function revokeInvitation(c: Context<AppEnv>) {
  const db = c.get("db");
  const { workspaceId, id } = requireParams(c, "workspaceId", "id");

  const [existing] = await db
    .select()
    .from(invitation)
    .where(and(eq(invitation.id, id), eq(invitation.workspaceId, workspaceId)))
    .limit(1);

  if (!existing) {
    return errorResponse(c, "Invitation not found", 404);
  }

  await db.update(invitation).set({ status: "revoked" }).where(eq(invitation.id, id));

  const revokedInvitation = { ...existing, status: "revoked" as const };
  dispatchWebhook(c, { workspaceId }, [
    { event: "invitation.revoked", data: buildInvitationEventData(revokedInvitation) },
  ]);

  return c.json({ ok: true });
}

export async function listMyPendingInvitations(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const db = c.get("db");

  const invitations = await db
    .select({
      id: invitation.id,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
      workspace: { id: workspace.id, name: workspace.name },
      invitedBy: { id: userTable.id, name: userTable.name, email: userTable.email },
    })
    .from(invitation)
    .leftJoin(workspace, eq(invitation.workspaceId, workspace.id))
    .leftJoin(userTable, eq(invitation.invitedBy, userTable.id))
    .where(
      and(
        eq(invitation.email, normalizeEmail(user.email)),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date())
      )
    );

  return c.json({ invitations });
}

export async function getInvitation(c: Context<AppEnv>) {
  const db = c.get("db");
  const token = requireParam(c, "token");

  const [inv] = await db.select().from(invitation).where(eq(invitation.token, token)).limit(1);

  if (!inv) {
    return errorResponse(c, "Invitation not found", 404);
  }

  if (inv.status !== "pending") {
    return errorResponse(c, `Invitation is ${inv.status}`, 400);
  }

  if (inv.expiresAt < new Date()) {
    return errorResponse(c, "Invitation has expired", 400);
  }

  let ws: { id: string; name: string } | undefined;
  let inviter: { id: string; name: string; email: string } | null = null;

  if (inv.invitedBy) {
    const [wsResult, inviterResult] = await db.batch([
      db
        .select({ id: workspace.id, name: workspace.name })
        .from(workspace)
        .where(eq(workspace.id, inv.workspaceId))
        .limit(1),
      db
        .select({ id: userTable.id, name: userTable.name, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, inv.invitedBy))
        .limit(1),
    ] as const);

    [ws] = wsResult;
    inviter = inviterResult[0] ?? null;
  } else {
    [ws] = await db
      .select({ id: workspace.id, name: workspace.name })
      .from(workspace)
      .where(eq(workspace.id, inv.workspaceId))
      .limit(1);
  }

  return c.json({
    invitation: {
      id: inv.id,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
      workspace: ws ? { id: ws.id, name: ws.name } : null,
      invitedBy: inviter,
    },
  });
}

export async function acceptInvitation(c: Context<AppEnv>) {
  const user = c.get("user")!;
  const db = c.get("db");
  const body = validJson(c, acceptInvitationSchema);

  let selector;
  if (body.token !== undefined) {
    selector = eq(invitation.token, body.token);
  } else if (body.invitationId !== undefined) {
    selector = eq(invitation.id, body.invitationId);
  } else {
    return errorResponse(c, "Provide exactly one of token or invitationId", 400);
  }

  const [inv] = await db.select().from(invitation).where(selector).limit(1);

  if (!inv) {
    return errorResponse(c, "Invitation not found", 404);
  }

  if (inv.status !== "pending") {
    return errorResponse(c, `Invitation is ${inv.status}`, 409);
  }

  if (inv.expiresAt < new Date()) {
    return errorResponse(c, "Invitation has expired", 400);
  }

  if (normalizeEmail(inv.email) !== normalizeEmail(user.email)) {
    return errorResponse(c, "This invitation was sent to a different email address", 403);
  }

  const [existingMember] = await db
    .select()
    .from(workspaceMember)
    .where(
      and(eq(workspaceMember.workspaceId, inv.workspaceId), eq(workspaceMember.userId, user.id))
    )
    .limit(1);

  if (existingMember) {
    return errorResponse(c, "You are already a member of this workspace", 400);
  }

  const now = new Date();
  const newMemberId = crypto.randomUUID();

  const stillPending = and(eq(invitation.id, inv.id), eq(invitation.status, "pending"));
  const joinedAtSeconds = Math.floor(now.getTime() / 1000);

  let claimed: { id: string }[];
  try {
    [, , claimed] = await db.batch([
      db.insert(workspaceMember).select(
        sql`SELECT ${newMemberId}, "invitation"."workspaceId", ${user.id}, "invitation"."role", "invitation"."invitedBy", ${joinedAtSeconds}
            FROM "invitation"
            WHERE "invitation"."id" = ${inv.id} AND "invitation"."status" = 'pending'`
      ),
      db
        .update(workspace)
        .set({ updatedAt: now })
        .where(
          and(
            eq(workspace.id, inv.workspaceId),
            exists(
              db
                .select({ ok: sql`1` })
                .from(invitation)
                .where(stillPending)
            )
          )
        ),
      db
        .update(invitation)
        .set({ status: "accepted", acceptedAt: now })
        .where(stillPending)
        .returning({ id: invitation.id }),
    ] as const);
  } catch (error) {
    const [alreadyMember] = await db
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(
        and(eq(workspaceMember.workspaceId, inv.workspaceId), eq(workspaceMember.userId, user.id))
      )
      .limit(1);

    if (alreadyMember) {
      return errorResponse(c, "You are already a member of this workspace", 400);
    }

    throwWithContext(error, "acceptInvitation");
  }

  if (claimed.length === 0) {
    const [current] = await db
      .select({ status: invitation.status })
      .from(invitation)
      .where(eq(invitation.id, inv.id))
      .limit(1);

    return errorResponse(c, `Invitation is ${current?.status ?? "no longer pending"}`, 409);
  }

  const acceptedInvitation = { ...inv, status: "accepted" as const };
  const joinedUser = { id: user.id, name: user.name, email: user.email };
  dispatchWebhook(c, { workspaceId: inv.workspaceId }, [
    { event: "invitation.accepted", data: buildInvitationEventData(acceptedInvitation) },
    {
      event: "workspace.member_joined",
      data: buildMemberEventData(
        { userId: user.id, workspaceId: inv.workspaceId },
        inv.role,
        joinedUser
      ),
    },
  ]);

  return c.json({ ok: true, workspaceId: inv.workspaceId });
}
