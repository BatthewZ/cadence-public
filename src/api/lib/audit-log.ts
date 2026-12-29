import type { Context } from "hono";

import { auditLog } from "../../db/schema";
import type { AppEnv } from "../env";
import { deferWork } from "./defer";
import { logError, loggablePath } from "./log-path";

export function newAuditLogId(): string {
  return crypto.randomUUID();
}

type AuditLogEventInput = {
  apiTokenId: string | null;
  actorUserId: string;
  workspaceId: string;
  resourceType: string;
  resourceId: string | null;
  action: string;
  method: string;
  path: string;
  status: number;
  metadata?: Record<string, unknown> | null;
};

export type RecordPatAuditLogInput = AuditLogEventInput & {
  apiTokenId: string;
};

function persistAuditLogRow(c: Context<AppEnv>, op: string, input: AuditLogEventInput): void {
  deferWork(c, async () => {
    try {
      const db = c.get("db");
      const metadataJson =
        input.metadata && Object.keys(input.metadata).length > 0
          ? JSON.stringify(input.metadata)
          : null;

      await db.insert(auditLog).values({
        id: newAuditLogId(),
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        apiTokenId: input.apiTokenId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        action: input.action,
        method: input.method,
        path: input.path,
        status: input.status,
        metadata: metadataJson,
        createdAt: new Date(),
      });
    } catch (error) {
      logError(
        "Failed to store audit log row",
        {
          lib: "audit-log",
          op,
          apiTokenId: input.apiTokenId,
          workspaceId: input.workspaceId,
          path: loggablePath(c),
        },
        error,
        c
      );
    }
  });
}

export function recordPatAuditLog(c: Context<AppEnv>, input: RecordPatAuditLogInput): void {
  persistAuditLogRow(c, "recordPatAuditLog", input);
}

export type RecordWorkspaceDataEventInput = {
  workspaceId: string;
  actorUserId: string;
  action: "export" | "import";
  metadata?: Record<string, unknown> | null;
};

export function recordWorkspaceDataEvent(
  c: Context<AppEnv>,
  input: RecordWorkspaceDataEventInput
): void {
  persistAuditLogRow(c, "recordWorkspaceDataEvent", {
    apiTokenId: c.get("apiToken")?.id ?? null,
    actorUserId: input.actorUserId,
    workspaceId: input.workspaceId,
    resourceType: "workspace",
    resourceId: input.workspaceId,
    action: input.action,
    method: c.req.method,
    path: c.req.path,
    status: 200,
    metadata: input.metadata ?? null,
  });
}
