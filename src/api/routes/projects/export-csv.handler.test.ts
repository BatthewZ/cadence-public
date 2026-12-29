import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AppEnv } from "../../env";
import { requireAccess } from "../../middleware/authorize";
import {
  createTestD1,
  fakeAuth,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
} from "../../test-utils";
import { exportProjectCsv } from "./export-csv.handler";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let emptyProjectId: string;

async function seedTaskLabelRow(taskId: string, labelId: string) {
  await d1
    .prepare("INSERT INTO task_label (id, taskId, labelId, createdAt) VALUES (?, ?, ?, ?)")
    .bind(crypto.randomUUID(), taskId, labelId, Math.floor(Date.now() / 1000))
    .run();
}

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

  projectId = await seedProject(d1, workspaceId, { name: "CSV Export Project" });
  await seedProjectMember(d1, projectId, TEST_USER_2.id, "viewer");

  const todoGroupId = await seedTaskGroup(d1, projectId, { name: "To Do" });
  const doneGroupId = await seedTaskGroup(d1, projectId, { name: "Done" });

  const fullTaskId = await seedTask(d1, projectId, todoGroupId, {
    title: "Ship exporter",
    assigneeId: TEST_USER.id,
    dueDate: new Date("2026-03-05"),
    priority: "high",
    cost: 1050,
    completed: false,
  });
  const urgentLabelId = await seedLabel(d1, projectId, "urgent");
  const bugLabelId = await seedLabel(d1, projectId, "bug");
  await seedTaskLabelRow(fullTaskId, urgentLabelId);
  await seedTaskLabelRow(fullTaskId, bugLabelId);

  await seedTask(d1, projectId, doneGroupId, {
    title: "=2+2",
    completed: true,
  });

  emptyProjectId = await seedProject(d1, workspaceId, { name: "Empty Project" });
  await seedTaskGroup(d1, emptyProjectId, { name: "Backlog" });
});

afterAll(async () => {
  await dispose();
});

function createApp(user: typeof TEST_USER | typeof TEST_USER_2) {
  const app = new Hono<AppEnv>();
  app.get(
    "/projects/:projectId/export/csv",
    fakeAuth(d1, user),
    requireAccess("project"),
    exportProjectCsv
  );
  return app;
}

describe("exportProjectCsv", () => {
  it("emits the exact CSV: header row, hardened title, joined labels, empty nullables, sliced date, cents as decimal", async () => {
    const app = createApp(TEST_USER);
    const res = await app.request(`/projects/${projectId}/export/csv`);

    expect(res.status).toBe(200);
    const body = await res.text();
    const expected =
      [
        "title,group,assignee_email,due_date,priority,labels,completed,cost",
        "Ship exporter,To Do,test@example.com,2026-03-05,high,bug;urgent,false,10.50",
        "'=2+2,Done,,,none,,true,",
      ].join("\r\n") + "\r\n";
    expect(body).toBe(expected);
  });

  it("sets text/csv Content-Type and an attachment Content-Disposition named after the project", async () => {
    const app = createApp(TEST_USER);
    const res = await app.request(`/projects/${projectId}/export/csv`);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="CSV Export Project.csv"'
    );
  });

  it("allows a project viewer to export (200) — read access is the only gate", async () => {
    const app = createApp(TEST_USER_2);
    const res = await app.request(`/projects/${projectId}/export/csv`);

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body.startsWith("title,group,assignee_email,")).toBe(true);
    expect(body).toContain("'=2+2");
  });

  it("returns a headers-only CSV for a project with no tasks", async () => {
    const app = createApp(TEST_USER);
    const res = await app.request(`/projects/${emptyProjectId}/export/csv`);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(
      "title,group,assignee_email,due_date,priority,labels,completed,cost\r\n"
    );
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="Empty Project.csv"');
  });
});
