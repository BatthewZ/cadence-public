import type { User } from "better-auth/types";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

import { ACCOUNT_HEADER, WRITE_ERROR_CODES } from "../../shared/constants/offline-sync";
import type { AppBindings, AppEnv, AppVariables } from "../env";
import {
  bumpLastUsedAt,
  requireTokenHashPepper,
  TOKEN_PREFIX,
  verifyToken,
} from "../lib/api-tokens";
import { createAuth } from "../lib/auth";
import { errorResponse } from "../lib/error-response";
import { logError, loggablePath } from "../lib/log-path";

const PAT_BEARER_PREFIX = `Bearer ${TOKEN_PREFIX}`;

function refuseOtherAccount(c: Context<AppEnv>, userId: string): Response | null {
  const intendedFor = c.req.header(ACCOUNT_HEADER);
  if (intendedFor === undefined || intendedFor === userId) return null;
  return errorResponse(c, "This browser is now signed in to a different account", 409, {
    code: WRITE_ERROR_CODES.accountMismatch,
  });
}

export const authSessionMiddleware = createMiddleware<{
  Bindings: AppBindings;
  Variables: AppVariables;
}>(async (c, next) => {
  const cookieHeader = c.req.header("cookie");
  const authHeader = c.req.header("authorization");

  if (!cookieHeader && !authHeader) {
    c.set("user", null);
    c.set("session", null);
    c.set("apiToken", null);
    await next();
    return;
  }

  if (authHeader && authHeader.startsWith(PAT_BEARER_PREFIX)) {
    const plaintext = authHeader.slice("Bearer ".length);
    const db = c.get("db");

    const pepper = requireTokenHashPepper(c.env.TOKEN_HASH_PEPPER);

    const result = await verifyToken(db, plaintext, pepper);
    if (!result) {
      return errorResponse(c, "Invalid API token", 401);
    }
    const refusal = refuseOtherAccount(c, result.user.id);
    if (refusal) return refusal;

    const bridgedUser: User = {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      emailVerified: result.user.emailVerified,
      image: result.user.image,
      createdAt: result.user.createdAt,
      updatedAt: result.user.updatedAt,
    };

    c.set("user", bridgedUser);
    c.set("session", null);
    c.set("apiToken", result.token);
    c.set("workspaceMembership", result.workspaceMembership);

    bumpLastUsedAt(c, result.token.id);

    await next();
    return;
  }

  const auth = createAuth(c.env);

  let session: Awaited<ReturnType<typeof auth.api.getSession>> = null;
  try {
    session = await auth.api.getSession({
      headers: c.req.raw.headers,
    });
  } catch (error) {
    logError(
      "Session lookup failed",
      { middleware: "authSession", method: c.req.method, path: loggablePath(c) },
      error,
      c
    );
    if (c.req.header(ACCOUNT_HEADER) !== undefined) {
      return errorResponse(c, "Could not check which account is signed in. Try again.", 503);
    }
  }

  if (session) {
    const refusal = refuseOtherAccount(c, session.user.id);
    if (refusal) return refusal;
    c.set("user", session.user);
    c.set("session", session.session);
  } else {
    c.set("user", null);
    c.set("session", null);
  }
  c.set("apiToken", null);

  await next();
});
