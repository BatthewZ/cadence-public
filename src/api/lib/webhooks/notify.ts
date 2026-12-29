import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { user as schemaUser } from "../../../db/schema";
import { project } from "../../../db/schema/project";
import { workspace } from "../../../db/schema/workspace";
import type { AppEnv } from "../../env";
import { deferWork } from "../defer";
import { createEmailService } from "../email";
import { resolveEmailFrom } from "../email/from";
import { workspaceSettingsUrl } from "../email/settings-url";
import { webhookCreatedEmail } from "../email/templates/webhook-created";
import { logError } from "../log-path";

export function scheduleWebhookCreatedEmail(
  c: Context<AppEnv>,
  args: {
    workspaceId: string;
    webhookName: string;
    webhookUrl: string;
    events: string[];
    projectId: string | null;
    createdAt: Date;
  }
): void {
  deferWork(c, async () => {
    try {
      const db = c.get("db");
      const env = c.env;
      const user = c.get("user");
      if (!user) {
        return;
      }

      const [[ws], projectRow] = await Promise.all([
        db
          .select({ name: workspace.name, slug: workspace.slug })
          .from(workspace)
          .where(eq(workspace.id, args.workspaceId))
          .limit(1),
        args.projectId
          ? db
              .select({ name: project.name })
              .from(project)
              .where(eq(project.id, args.projectId))
              .limit(1)
          : Promise.resolve<{ name: string }[]>([]),
      ]);
      const workspaceName = ws?.name ?? "your workspace";
      const projectName = args.projectId ? (projectRow[0]?.name ?? null) : null;

      const token = c.get("apiToken");
      const createdVia: { kind: "cookie" } | { kind: "pat"; tokenName: string } = token
        ? { kind: "pat", tokenName: token.name }
        : { kind: "cookie" };

      const [recipient] = await db
        .select({ name: schemaUser.name, email: schemaUser.email })
        .from(schemaUser)
        .where(eq(schemaUser.id, user.id))
        .limit(1);
      const recipientName = recipient?.name ?? user.name ?? "there";
      const recipientEmail = recipient?.email ?? user.email;
      if (!recipientEmail) return;

      const emailService = createEmailService({
        RESEND_API_KEY: env.RESEND_API_KEY,
        EMAIL_FROM: env.EMAIL_FROM,
      });

      const { subject, html, text } = webhookCreatedEmail({
        recipientName,
        workspaceName,
        webhookName: args.webhookName,
        webhookUrl: args.webhookUrl,
        events: args.events,
        projectName,
        createdVia,
        createdAt: args.createdAt,
        settingsUrl: workspaceSettingsUrl(env, ws, "webhooks"),
      });

      await emailService.send({
        to: recipientEmail,
        from: resolveEmailFrom(env),
        subject,
        html,
        text,
      });
    } catch (error) {
      logError(
        "Failed to send webhook created email",
        {
          lib: "webhooks/notify",
          op: "scheduleWebhookCreatedEmail",
          workspaceId: args.workspaceId,
        },
        error,
        c
      );
    }
  });
}
