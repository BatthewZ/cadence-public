import { format } from "node:util";

import type { Context } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppEnv } from "../env";
import { recordWorkspaceDataEvent } from "./audit-log";

const TOKEN = "Zk39-fQ7w_LmX2vB8nRt4Yp6";

describe("a row that cannot be stored", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is reported by operation and workspace, without credentials from the path or the query", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const path = `/api/invitations/${TOKEN}`;
    const db = {
      insert: () => ({
        values: () =>
          Promise.reject(new Error(`Failed query: insert into audit_log\nparams: w1,${path}`)),
      }),
    };
    const c = {
      req: { url: `http://localhost${path}`, path, method: "GET" },
      get: (key: string) => (key === "db" ? db : undefined),
      get executionCtx() {
        throw new Error("This context has no ExecutionContext");
      },
    } as unknown as Context<AppEnv>;

    recordWorkspaceDataEvent(c, { actorUserId: "u1", workspaceId: "w1", action: "export" });
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledOnce());

    const line = errorSpy.mock.calls.map((args: unknown[]) => format(...args)).join("\n");
    expect(line).not.toContain(TOKEN);
    expect(line).toContain('"op":"recordWorkspaceDataEvent"');
    expect(line).toContain('"workspaceId":"w1"');
    expect(line).toContain('"path":"/api/invitations/:token"');
    expect(line).toContain("Failed query: insert into audit_log");
  });
});
