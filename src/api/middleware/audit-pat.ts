import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";

import type { AppEnv } from "../env";
import { recordPatAuditLog } from "../lib/audit-log";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type DerivedAuditFields = {
  resourceType: string;
  resourceId: string | null;
  action: string;
};

export function deriveAuditFields(
  routePath: string,
  method: string
): DerivedAuditFields & { idParamName: string | null } {
  const segments = routePath.split("/").filter((s) => s.length > 0);

  const fallback = (): DerivedAuditFields & { idParamName: string | null } => ({
    resourceType: "unknown",
    resourceId: null,
    action: methodToAction(method),
    idParamName: null,
  });

  if (segments.length === 0) return fallback();

  const last = segments[segments.length - 1] ?? "";
  const lastIsParam = last.startsWith(":");

  if (lastIsParam) {
    const resource = segments[segments.length - 2] ?? "unknown";
    return {
      resourceType: resource,
      idParamName: last.slice(1),
      resourceId: null,
      action: methodToAction(method),
    };
  }

  const prev = segments[segments.length - 2];
  if (prev && prev.startsWith(":")) {
    if (last.endsWith("s")) {
      return {
        resourceType: last,
        idParamName: null,
        resourceId: null,
        action: methodToAction(method),
      };
    }
    const resource = segments[segments.length - 3] ?? "unknown";
    return {
      resourceType: resource,
      idParamName: prev.slice(1),
      resourceId: null,
      action: last,
    };
  }

  return {
    resourceType: last,
    idParamName: null,
    resourceId: null,
    action: methodToAction(method),
  };
}

function methodToAction(method: string): string {
  switch (method.toUpperCase()) {
    case "POST":
      return "create";
    case "PUT":
      return "replace";
    case "PATCH":
      return "update";
    case "DELETE":
      return "delete";
    case "GET":
    case "HEAD":
      return "read";
    default:
      return method.toLowerCase();
  }
}

export const auditPatMutations = createMiddleware<AppEnv>(async (c, next) => {
  await next();

  const token = c.get("apiToken");
  if (!token) return;

  const method = c.req.method.toUpperCase();
  if (!MUTATION_METHODS.has(method)) return;

  const status = c.res.status;
  if (status < 200 || status >= 300) return;

  const matchedRoute = routePath(c, -1);
  const derived = deriveAuditFields(matchedRoute, method);
  const params = c.req.param() as Record<string, string>;

  const resourceId = derived.idParamName ? (params[derived.idParamName] ?? null) : null;

  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === derived.idParamName) continue;
    metadata[key] = value;
  }

  recordPatAuditLog(c, {
    apiTokenId: token.id,
    actorUserId: token.userId,
    workspaceId: token.workspaceId,
    resourceType: derived.resourceType,
    resourceId,
    action: derived.action,
    method,
    path: c.req.path,
    status,
    metadata,
  });
});
