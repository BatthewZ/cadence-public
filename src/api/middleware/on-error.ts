import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { AppEnv } from "../env";
import { errorResponse } from "../lib/error-response";
import { logError, loggablePath } from "../lib/log-path";

export function onError(error: Error, c: Context<AppEnv>): Response {
  if (error instanceof HTTPException && error.status < 500) {
    return errorResponse(c, error.message, error.status);
  }
  const requestId = c.get("requestId") ?? "unknown";

  logError("Unhandled error", { method: c.req.method, path: loggablePath(c), requestId }, error, c);
  return c.json({ error: "Internal Server Error", requestId }, 500);
}
