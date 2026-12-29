import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { ApiError } from "@/web/lib/api/client";
import { projectQuery, workspaceProjectsQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { editProject, type ProjectEdit, reorderProject } from "./projects";

const outbox = vi.hoisted(() => ({
  requests: [] as unknown[],
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: unknown[]) =>
    requests.map((request) => {
      outbox.requests.push(request);
      return new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }));
    }),
}));

const project = { id: "proj-1", name: "Launch", workspaceId: "ws-1" };
const row: WorkspaceProject = {
  ...project,
  description: null,
  status: "active",
  icon: "rocket",
  theme: null,
  position: "a1",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  memberCount: 2,
  taskGroupCount: 3,
};
const other: WorkspaceProject = { ...row, id: "proj-2", name: "Other", position: "a2" };

const DETAIL = projectQuery("proj-1").queryKey;
const LIST = workspaceProjectsQuery("ws-1").queryKey;
const PREVIEW = queryKeys.workspaces.dashboardMyTasksPreview("ws-1");
const WORKSPACE = queryKeys.workspaces.dashboard("ws-1");

let qc: QueryClient;
const cacheNow = () => [DETAIL, LIST, PREVIEW, WORKSPACE].map((key) => qc.getQueryData(key));
const detail = () => qc.getQueryData(DETAIL)?.project;
const listed = () => qc.getQueryData(LIST)?.projects[0];
const edit = (fields: ProjectEdit) => editProject.perform(qc, [{ project, fields }]);
const refuse = async (performing: Promise<unknown>) => {
  outbox.answers.shift()?.reject(new ApiError(403, "Admins only"));
  await performing;
};
const accept = async (performing: Promise<unknown>, changes: object) => {
  const reply = { project: { ...row, budget: null, autoAssignCreator: false, ...changes } };
  outbox.answers.shift()?.resolve({ status: "sent", data: reply });
  await performing;
};

beforeEach(() => {
  outbox.requests = [];
  outbox.answers = [];
  qc = new QueryClient();
  qc.setQueryData(DETAIL, { project: { ...project, status: "active", icon: "rocket" } });
  qc.setQueryData(LIST, { projects: [row, other] });
  const tasks = [
    { id: "t-1", title: "Plan", projectId: "proj-1", projectName: "Launch" },
    { id: "t-2", title: "Rest", projectId: "proj-2", projectName: "Other" },
  ];
  qc.setQueryData(PREVIEW, { tasks, nextCursor: null });
  qc.setQueryData(WORKSPACE, { overdueTasks: tasks });
});

describe("editing a project", () => {
  it("changes every cached copy at once and puts each back when refused", async () => {
    const before = cacheNow();
    const performing = edit({ name: "Lift-off", icon: null });
    expect(detail()).toMatchObject({ name: "Lift-off", icon: null });
    expect(listed()).toMatchObject({ name: "Lift-off", icon: null });
    for (const key of [PREVIEW, WORKSPACE]) {
      const names = JSON.stringify(qc.getQueryData(key));
      expect(names).toContain("Lift-off");
      expect(names).toContain("Other");
    }

    await refuse(performing);
    expect(cacheNow()).toEqual(before);
  });

  it("an earlier reply doesn't paint over a later edit of the same field", async () => {
    const first = edit({ theme: "noir" });
    void edit({ theme: null });
    await accept(first, { theme: "noir", updatedAt: "2026-02-02T00:00:00.000Z" });
    expect(listed()).toMatchObject({ theme: null, updatedAt: "2026-02-02T00:00:00.000Z" });
  });

  it("asks again for the workspace's column lists, which carry the project's name", async () => {
    const columns = queryKeys.workspaces.taskGroups("ws-1", ["proj-1", "proj-2"]);
    qc.setQueryData(columns, { taskGroups: [{ id: "g-1", projectName: "Launch" }] });
    await accept(edit({ name: "Lift-off" }), { name: "Lift-off" });
    expect(qc.getQueryState(columns)?.isInvalidated).toBe(true);
  });

  it.each<[ProjectEdit, string]>([
    [{ name: "Lift-off" }, "Rename project “Launch”"],
    [{ theme: "noir" }, "Change theme of project “Launch”"],
    [{ name: "Lift-off", status: "active" }, "Edit project “Launch”"],
  ])("queues %o as “%s”", (fields, label) => {
    void edit(fields);
    expect(outbox.requests).toEqual([
      { method: "PATCH", path: "/api/projects/proj-1", body: fields, label },
    ]);
  });
});

it("reordering moves the project in the list, and back when refused", async () => {
  const performing = reorderProject.perform(qc, [{ project, position: "a3" }]);
  expect(listed()?.position).toBe("a3");
  expect(outbox.requests).toMatchObject([
    { path: "/api/projects/proj-1/reorder", body: { position: "a3" } },
  ]);
  await refuse(performing);
  expect(listed()?.position).toBe("a1");
});
