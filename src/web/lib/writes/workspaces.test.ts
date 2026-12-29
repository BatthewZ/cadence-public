import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { ApiError } from "@/web/lib/api/client";
import { workspaceQuery, workspacesQuery } from "@/web/lib/queries";

import { editWorkspace } from "./workspaces";

const outbox = vi.hoisted((): { refuse?: (error: unknown) => void } => ({}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: () => [new Promise((_resolve, reject) => (outbox.refuse = reject))],
}));

const workspace = { id: "ws-1", name: "Acme", slug: "acme", ownerId: "user-1", theme: null };
const DETAIL = workspaceQuery("ws-1").queryKey;
const LIST = workspacesQuery().queryKey;
const LISTED_AT = 1_000;

let qc: QueryClient;

beforeEach(() => {
  qc = new QueryClient();
  qc.setQueryData(DETAIL, { workspace: { ...workspace, policy: DEFAULT_WORKSPACE_POLICY } });
  qc.setQueryData(LIST, { workspaces: [workspace] }, { updatedAt: LISTED_AT });
});

it("changes the workspace and the switcher's list, and puts both back when refused", async () => {
  const fields = { name: "Acme Ltd", theme: "noir" } as const;
  const performing = editWorkspace.perform(qc, [{ workspaceId: "ws-1", fields }]);
  expect(qc.getQueryData(DETAIL)?.workspace).toMatchObject(fields);
  expect(qc.getQueryData(LIST)?.workspaces[0]).toMatchObject(fields);

  outbox.refuse?.(new ApiError(403, "Admins only"));
  await performing;
  expect(qc.getQueryData(DETAIL)?.workspace).toMatchObject({ name: "Acme", theme: null });
  expect(qc.getQueryData(LIST)?.workspaces).toEqual([workspace]);
});

it("doesn't make the list's roles look newer than the member list's", () => {
  void editWorkspace.perform(qc, [{ workspaceId: "ws-1", fields: { theme: "noir" } }]);
  expect(qc.getQueryData(LIST)?.workspaces[0].theme).toBe("noir");
  expect(qc.getQueryState(LIST)?.dataUpdatedAt).toBe(LISTED_AT);
});
