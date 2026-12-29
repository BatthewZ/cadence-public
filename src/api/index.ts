import { Scalar } from "@scalar/hono-api-reference";
import { sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { createDb } from "../db";
import {
  ACCOUNT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
} from "../shared/constants/offline-sync";
import type { AppBindings, AppEnv } from "./env";
import { resolveAllowedOrigin } from "./lib/auth";
import { errorResponse } from "./lib/error-response";
import { logError, loggablePath } from "./lib/log-path";
import { auditPatMutations } from "./middleware/audit-pat";
import { authSessionMiddleware } from "./middleware/auth";
import { idempotency } from "./middleware/idempotency";
import { requestLogger } from "./middleware/logger";
import { onError } from "./middleware/on-error";
import { requestIdMiddleware } from "./middleware/request-id";
import { securityHeadersMiddleware, withSpaSecurityHeaders } from "./middleware/security-headers";
import { telemetryMiddleware } from "./middleware/telemetry";
import routes from "./routes";
import { handleScheduled } from "./scheduled";

const app = new Hono<AppEnv>();

app.onError(onError);

app.use("/api/*", requestIdMiddleware);
app.use("/api/*", requestLogger);
app.use("/api/*", telemetryMiddleware);
app.use("/api/*", securityHeadersMiddleware);

app.use("/api/*", async (c, next) => {
  c.set("db", createDb(c.env.DB));
  await next();
});

app.use(
  "/api/*",
  cors({
    origin: (origin, c) => {
      const env = c.env as AppBindings;
      return resolveAllowedOrigin(origin, env.BETTER_AUTH_URL, env.TRUSTED_ORIGINS);
    },
    allowHeaders: ["Content-Type", "Authorization", IDEMPOTENCY_KEY_HEADER, ACCOUNT_HEADER],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposeHeaders: [IDEMPOTENT_REPLAYED_HEADER],
    credentials: true,
  })
);

const FAVICON_LINKS =
  '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />' +
  '<link rel="icon" type="image/png" href="/favicon.png" />';

const withCadenceFavicon = (handler: MiddlewareHandler<AppEnv>): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const response = await handler(c, next);
    if (!response) {
      return response;
    }
    const html = await response.text();
    const patched = html.includes("</head>")
      ? html.replace("</head>", `${FAVICON_LINKS}</head>`)
      : html;
    return c.html(patched);
  };
};

app.get(
  "/api/docs",
  withCadenceFavicon(
    Scalar<AppEnv>({
      url: "/api/openapi.json",
      pageTitle: "Cadence API",
    })
  )
);

app.get(
  "/api/docs/webhooks",
  withCadenceFavicon(
    Scalar<AppEnv>({
      url: "/api/openapi.json",
      pageTitle: "Cadence Webhook API",
    })
  )
);

app.get("/api/health", async (c) => {
  const db = c.get("db");
  try {
    await db.run(sql`SELECT 1`);
    return c.json({ ok: true, db: "healthy" });
  } catch (err) {
    return c.json(
      { ok: false, db: "unhealthy", error: err instanceof Error ? err.message : "Unknown error" },
      503
    );
  }
});

app.use("/api/*", authSessionMiddleware);

app.use("/api/*", idempotency);

app.use("/api/*", auditPatMutations);

app.route("/api", routes);

app.all("/api/*", (c) => {
  return errorResponse(c, "Not Found", 404);
});

app.get("/robots.txt", () => {
  const body = ["User-agent: *", "Allow: /", "Disallow: /api/", "Disallow: /w/"].join("\n");
  return withSpaSecurityHeaders(
    new Response(body, { headers: { "Content-Type": "text/plain" } }),
    "/robots.txt"
  );
});

app.all("*", async (c) => {
  try {
    const response = await c.env.ASSETS.fetch(c.req.raw);
    return withSpaSecurityHeaders(response, c.req.path);
  } catch (error) {
    logError(
      "Failed to serve the app",
      { handler: "spaFallback", method: c.req.method, path: loggablePath(c) },
      error,
      c
    );
    const errorHtml =
      "<!DOCTYPE html><html><head><title>Error</title></head><body><h1>Something went wrong</h1><p>Please try again later.</p></body></html>";
    return withSpaSecurityHeaders(
      new Response(errorHtml, {
        status: 500,
        headers: { "Content-Type": "text/html" },
      }),
      c.req.path
    );
  }
});

export default {
  fetch: app.fetch,
  scheduled: handleScheduled,
};
