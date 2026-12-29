import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";
import { loggablePath, logInfo } from "../lib/log-path";

export const requestLogger = createMiddleware<AppEnv>(async (c, next) => {
  const start = Date.now();
  await next();
  const duration = Date.now() - start;

  logInfo("Request handled", {
    method: c.req.method,
    path: loggablePath(c),
    status: c.res.status,
    duration,
    requestId: c.get("requestId") ?? null,
    ip: c.req.header("cf-connecting-ip") ?? null,
    userAgent: c.req.header("user-agent")?.slice(0, 128) ?? null,
  });
});
