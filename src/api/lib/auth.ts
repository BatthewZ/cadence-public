import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { isAPIError } from "better-auth/api";
import { eq, inArray } from "drizzle-orm";

import { createDb } from "../../db";
import * as schema from "../../db/schema";
import type { AppBindings } from "../env";
import { createEmailService } from "./email";
import { resolveEmailFrom } from "./email/from";
import { emailVerificationEmail } from "./email/templates/email-verification";
import { passwordResetEmail } from "./email/templates/password-reset";
import { logError, logLibraryReport, logWarning } from "./log-path";
import { createMigratingVerify, hashPassword } from "./password";
import { isResetCooldownActive } from "./password-reset-cooldown";

let cachedAuth: ReturnType<typeof betterAuth> | null = null;
let cachedSecret: string | null = null;

type AuthLog = NonNullable<NonNullable<BetterAuthOptions["logger"]>["log"]>;

const logWithoutCredentials: AuthLog = (level, message, ...details: unknown[]) => {
  logLibraryReport("better-auth", level, message, details);
};

function handOverUnexpectedErrors(error: unknown): void {
  if (!isAPIError(error)) throw error;
  if (error.status === "INTERNAL_SERVER_ERROR") {
    logWithoutCredentials("error", error.status, error);
  }
}

export function createAuth(env: AppBindings) {
  if (cachedAuth && cachedSecret === env.BETTER_AUTH_SECRET) {
    return cachedAuth;
  }

  const db = createDb(env.DB);
  const emailService = createEmailService(env);
  const fromAddress = resolveEmailFrom(env);

  const options: BetterAuthOptions = {
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.BETTER_AUTH_URL, ...parseTrustedOrigins(env.TRUSTED_ORIGINS)],
    logger: { log: logWithoutCredentials },
    // Not logger.log alone: Better Auth's router prints an unhandled error itself, raw.
    onAPIError: { onError: handOverUnexpectedErrors },
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 300,
      },
      updateAge: 3600,
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      password: {
        hash: hashPassword,
        verify: createMigratingVerify(async (oldHash, newHash) => {
          await db
            .update(schema.account)
            .set({ password: newHash, updatedAt: new Date() })
            .where(eq(schema.account.password, oldHash));
        }),
      },
      sendResetPassword: async ({ user, url }) => {
        if (await isResetCooldownActive(db, user.id)) {
          logWarning("Password reset cooldown active, skipping email", { userId: user.id });
          return;
        }
        try {
          const { subject, html, text } = passwordResetEmail({ url });
          await emailService.send({
            to: user.email,
            from: fromAddress,
            subject,
            html,
            text,
          });
        } catch (error) {
          logError("Failed to send password reset email", { userId: user.id }, error);
        }
      },
    },
    emailVerification: {
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        try {
          const { subject, html, text } = emailVerificationEmail({ url });
          await emailService.send({
            to: user.email,
            from: fromAddress,
            subject,
            html,
            text,
          });
        } catch (error) {
          logError("Failed to send verification email", { userId: user.id }, error);
        }
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (deletedUser) => {
          const workspaceIds = db
            .select({ id: schema.workspace.id })
            .from(schema.workspace)
            .where(eq(schema.workspace.ownerId, deletedUser.id));
          const projectIds = db
            .select({ id: schema.project.id })
            .from(schema.project)
            .where(inArray(schema.project.workspaceId, workspaceIds));
          await db.delete(schema.task).where(inArray(schema.task.projectId, projectIds));
        },
      },
    },
  };

  const auth = betterAuth(options);

  cachedAuth = auth;
  cachedSecret = env.BETTER_AUTH_SECRET;
  return auth;
}

export function resetAuthCache() {
  cachedAuth = null;
  cachedSecret = null;
}

export type Auth = ReturnType<typeof createAuth>;

export function parseTrustedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

let cachedAllowedSet: Set<string> | null = null;
let cachedAllowedKey: string | null = null;

export function resolveAllowedOrigin(
  origin: string,
  baseUrl: string,
  trustedOrigins?: string
): string | null {
  const key = `${baseUrl}\0${trustedOrigins ?? ""}`;
  if (!cachedAllowedSet || cachedAllowedKey !== key) {
    cachedAllowedSet = new Set([baseUrl, ...parseTrustedOrigins(trustedOrigins)]);
    cachedAllowedKey = key;
  }
  return cachedAllowedSet.has(origin) ? origin : null;
}

export function resetAllowedOriginCache() {
  cachedAllowedSet = null;
  cachedAllowedKey = null;
}
