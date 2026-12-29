/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  importTasksResponseSchema,
  taskDetailSchema,
} from "../../../shared/schemas/responses/tasks";
import { importTasksSchema, updateTaskSchema } from "../../../shared/schemas/task";
import type { AppEnv } from "../../env";
import { requireAccess } from "../../middleware/authorize";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  installFetchSpy,
  jsonRequest,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  sendAndSettle,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../test-utils";
import { getTask, importTasks, updateTask } from "./tasks.handlers";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);

  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, TEST_USER.id, "admin");
  await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");
  await seedProjectMember(d1, projectId, TEST_USER_2.id, "viewer");
});

afterAll(async () => {
  await dispose();
});

function importApp(user: TestUserFixture = TEST_USER) {
  const app = new Hono<AppEnv>();
  app.post(
    "/projects/:projectId/tasks/import",
    fakeAuth(d1, user),
    requireAccess("project", "admin", "member"),
    validateBody(importTasksSchema),
    importTasks
  );
  return app;
}

function postImport(app: Hono<AppEnv>, body: unknown) {
  return sendAndSettle(app, jsonRequest("POST", `/projects/${projectId}/tasks/import`, body));
}

interface ImportCounters {
  created: number;
  skipped: number;
  total: number;
}

async function tasksInGroup(groupId: string) {
  const { results } = await d1
    .prepare(
      `SELECT id, title, source_uid AS sourceUid, startDate, dueDate, position, completed
       FROM task WHERE taskGroupId = ? ORDER BY position ASC`
    )
    .bind(groupId)
    .all<{
      id: string;
      title: string;
      sourceUid: string | null;
      startDate: number | null;
      dueDate: number | null;
      position: string;
      completed: number;
    }>();
  return results;
}

describe("importTasks — happy path", () => {
  it("creates tasks with dates + sourceUid, appended after existing tasks in strictly increasing position order", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import HP" });
    await seedTask(d1, projectId, groupId, { title: "Existing", position: "a5" });

    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        {
          title: "Sprint review",
          description: "Quarterly review",
          startDate: "2030-06-01",
          dueDate: "2030-06-02",
          sourceUid: "hp-uid-1@cal.example.com",
        },
        { title: "Retro", dueDate: "2030-06-03", sourceUid: "hp-uid-2@cal.example.com" },
        { title: "No dates, no uid" },
      ],
    });

    expect(res.status).toBe(201);
    const body = await res.json<ImportCounters>();
    expect(body).toEqual({ created: 3, skipped: 0, total: 3 });
    expect(importTasksResponseSchema.safeParse(body).success).toBe(true);

    const rows = await tasksInGroup(groupId);
    expect(rows.map((r) => r.title)).toEqual([
      "Existing",
      "Sprint review",
      "Retro",
      "No dates, no uid",
    ]);

    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].position > rows[i - 1].position).toBe(true);
    }

    const [, review, retro, bare] = rows;
    expect(review.sourceUid).toBe("hp-uid-1@cal.example.com");
    expect(review.startDate).toBe(new Date("2030-06-01").getTime() / 1000);
    expect(review.dueDate).toBe(new Date("2030-06-02").getTime() / 1000);
    expect(retro.sourceUid).toBe("hp-uid-2@cal.example.com");
    expect(retro.startDate).toBeNull();
    expect(bare.sourceUid).toBeNull();
    expect(bare.startDate).toBeNull();
    expect(bare.dueDate).toBeNull();
  });

  it("imports 120 rows — exercises the D1 bound-parameter chunking for both the batch INSERT and the dedupe SELECT", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Bulk" });
    const tasks = Array.from({ length: 120 }, (_, i) => ({
      title: `Bulk event ${i}`,
      sourceUid: `bulk-uid-${i}@cal.example.com`,
    }));

    const res = await postImport(importApp(), { taskGroupId: groupId, tasks });

    expect(res.status).toBe(201);
    expect(await res.json<ImportCounters>()).toEqual({ created: 120, skipped: 0, total: 120 });

    const rows = await tasksInGroup(groupId);
    expect(rows).toHaveLength(120);
    expect(rows.map((r) => r.title)).toEqual(tasks.map((t) => t.title));
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].position > rows[i - 1].position).toBe(true);
    }

    const again = await postImport(importApp(), { taskGroupId: groupId, tasks });
    expect(again.status).toBe(201);
    expect(await again.json<ImportCounters>()).toEqual({ created: 0, skipped: 120, total: 120 });
    expect(await tasksInGroup(groupId)).toHaveLength(120);
  });

  it("marks imported tasks completed when the target group is a completion group (same rule as createTask)", async () => {
    const groupId = await seedTaskGroup(d1, projectId, {
      name: "Import Done",
      isCompletionGroup: true,
    });

    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [{ title: "Already done", sourceUid: "done-uid-1@cal.example.com" }],
    });

    expect(res.status).toBe(201);
    const rows = await tasksInGroup(groupId);
    expect(rows[0].completed).toBe(1);
  });
});

describe("importTasks — dedupe via sourceUid", () => {
  it("re-importing the same payload skips every UID-bearing event", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Dedupe" });
    const payload = {
      taskGroupId: groupId,
      tasks: [
        { title: "Standup", sourceUid: "dd-uid-1@cal.example.com" },
        { title: "Planning", sourceUid: "dd-uid-2@cal.example.com" },
        { title: "Demo", sourceUid: "dd-uid-3@cal.example.com" },
      ],
    };

    const first = await postImport(importApp(), payload);
    expect(first.status).toBe(201);
    expect(await first.json<ImportCounters>()).toEqual({ created: 3, skipped: 0, total: 3 });

    const second = await postImport(importApp(), payload);
    expect(second.status).toBe(201);
    expect(await second.json<ImportCounters>()).toEqual({ created: 0, skipped: 3, total: 3 });

    expect(await tasksInGroup(groupId)).toHaveLength(3);
  });

  it("mixed payload: creates new events, skips already-imported ones", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Mixed" });

    await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        { title: "Old A", sourceUid: "mx-uid-a@cal.example.com" },
        { title: "Old B", sourceUid: "mx-uid-b@cal.example.com" },
      ],
    });

    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        { title: "Old A updated title", sourceUid: "mx-uid-a@cal.example.com" },
        { title: "New C", sourceUid: "mx-uid-c@cal.example.com" },
        { title: "New D", sourceUid: "mx-uid-d@cal.example.com" },
      ],
    });

    expect(res.status).toBe(201);
    expect(await res.json<ImportCounters>()).toEqual({ created: 2, skipped: 1, total: 3 });

    const rows = await tasksInGroup(groupId);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.title)).toContain("Old A");
    expect(rows.map((r) => r.title)).not.toContain("Old A updated title");
  });

  it("a UID duplicated WITHIN one payload is created once and skipped once (would otherwise trip the unique index and roll back the batch)", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import IntraDup" });

    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        { title: "First occurrence", sourceUid: "intra-uid@cal.example.com" },
        { title: "Second occurrence", sourceUid: "intra-uid@cal.example.com" },
      ],
    });

    expect(res.status).toBe(201);
    expect(await res.json<ImportCounters>()).toEqual({ created: 1, skipped: 1, total: 2 });
    const rows = await tasksInGroup(groupId);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("First occurrence");
  });

  it("events WITHOUT a sourceUid are never deduped — importing twice duplicates them (documented behavior)", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import NoUid" });
    const payload = { taskGroupId: groupId, tasks: [{ title: "Anonymous event" }] };

    expect(await (await postImport(importApp(), payload)).json<ImportCounters>()).toEqual({
      created: 1,
      skipped: 0,
      total: 1,
    });
    expect(await (await postImport(importApp(), payload)).json<ImportCounters>()).toEqual({
      created: 1,
      skipped: 0,
      total: 1,
    });

    const rows = await tasksInGroup(groupId);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.title)).toEqual(["Anonymous event", "Anonymous event"]);
  });

  it("the same sourceUid in a DIFFERENT project is not a duplicate (dedupe is per project)", async () => {
    const otherProjectId = await seedProject(d1, workspaceId, { name: "Other Project" });
    await seedProjectMember(d1, otherProjectId, TEST_USER.id, "admin");
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import XProj A" });
    const otherGroupId = await seedTaskGroup(d1, otherProjectId, { name: "Import XProj B" });

    const first = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [{ title: "Shared event", sourceUid: "xproj-uid@cal.example.com" }],
    });
    expect(await first.json<ImportCounters>()).toEqual({ created: 1, skipped: 0, total: 1 });

    const second = await importApp().request(
      `/projects/${otherProjectId}/tasks/import`,
      jsonRequest("POST", `/projects/${otherProjectId}/tasks/import`, {
        taskGroupId: otherGroupId,
        tasks: [{ title: "Shared event", sourceUid: "xproj-uid@cal.example.com" }],
      })
    );
    expect(second.status).toBe(201);
    expect(await second.json<ImportCounters>()).toEqual({ created: 1, skipped: 0, total: 1 });
  });
});

describe("importTasks — validation", () => {
  it("rejects more than 500 items with 400 and inserts nothing", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Cap" });
    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: Array.from({ length: 501 }, (_, i) => ({ title: `Over cap ${i}` })),
    });

    expect(res.status).toBe(400);
    expect(await tasksInGroup(groupId)).toHaveLength(0);
  });

  it("rejects a payload containing one invalid item (start after due) with 400 and NO partial insert", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Range" });
    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        { title: "Valid", startDate: "2030-06-01", dueDate: "2030-06-02" },
        { title: "Inverted", startDate: "2030-06-05", dueDate: "2030-06-01" },
      ],
    });

    expect(res.status).toBe(400);
    expect(await tasksInGroup(groupId)).toHaveLength(0);
  });

  it("imports a start-without-due item as a start-only task (DTSTART with no DTEND)", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import StartOnly" });
    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [{ title: "Start only", startDate: "2030-06-01" }],
    });

    expect(res.status).toBe(201);
    const inserted = await tasksInGroup(groupId);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].startDate).toBe(Date.UTC(2030, 5, 1) / 1000);
    expect(inserted[0].dueDate).toBeNull();
  });

  it("returns 404 for a task group that does not exist", async () => {
    const res = await postImport(importApp(), {
      taskGroupId: crypto.randomUUID(),
      tasks: [{ title: "Orphan" }],
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 for a task group that belongs to a different project (no cross-project injection)", async () => {
    const foreignProjectId = await seedProject(d1, workspaceId, { name: "Foreign" });
    const foreignGroupId = await seedTaskGroup(d1, foreignProjectId, { name: "Foreign Group" });

    const res = await postImport(importApp(), {
      taskGroupId: foreignGroupId,
      tasks: [{ title: "Injected" }],
    });
    expect(res.status).toBe(404);
    expect(await tasksInGroup(foreignGroupId)).toHaveLength(0);
  });
});

describe("importTasks — side effects", () => {
  it("logs a batched 'created' activity row with newValue 'Imported' for every created task", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Activity" });

    const res = await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        { title: "Act A", sourceUid: "act-uid-a@cal.example.com" },
        { title: "Act B", sourceUid: "act-uid-b@cal.example.com" },
      ],
    });
    expect(res.status).toBe(201);

    const rows = await tasksInGroup(groupId);
    const { results: activities } = await d1
      .prepare(
        `SELECT taskId, action, newValue, actorId FROM task_activity
         WHERE taskId IN (?, ?) ORDER BY taskId`
      )
      .bind(rows[0].id, rows[1].id)
      .all<{ taskId: string; action: string; newValue: string | null; actorId: string }>();

    expect(activities).toHaveLength(2);
    for (const activity of activities) {
      expect(activity.action).toBe("created");
      expect(activity.newValue).toBe("Imported");
      expect(activity.actorId).toBe(TEST_USER.id);
    }
  });

  it("logs one activity row per task for a full 500-event calendar", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Full Calendar" });
    const tasks = Array.from({ length: 500 }, (_, i) => ({
      title: `Event ${i}`,
      sourceUid: `full-uid-${i}@cal.example.com`,
    }));

    const res = await postImport(importApp(), { taskGroupId: groupId, tasks });
    expect(await res.json<ImportCounters>()).toEqual({ created: 500, skipped: 0, total: 500 });

    const logged = await d1
      .prepare(
        `SELECT COUNT(*) AS rows, COUNT(DISTINCT taskId) AS tasks FROM task_activity
         WHERE newValue = 'Imported' AND action = 'created' AND apiTokenId IS NULL
           AND taskId IN (SELECT id FROM task WHERE taskGroupId = ?)`
      )
      .bind(groupId)
      .first();
    expect(logged).toEqual({ rows: 500, tasks: 500 });
  });

  it("dispatches NO task.created webhooks even when a webhook subscribes to the event (deliberate: bulk fan-out is webhook abuse)", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import NoHook" });
    await seedWebhook(d1, workspaceId, {
      url: "https://hooks.example.com/import-should-not-fire",
      events: JSON.stringify(["task.created"]),
    });

    const fetchSpy = installFetchSpy();
    try {
      const res = await postImport(importApp(), {
        taskGroupId: groupId,
        tasks: [
          { title: "Silent A", sourceUid: "hook-uid-a@cal.example.com" },
          { title: "Silent B", sourceUid: "hook-uid-b@cal.example.com" },
        ],
      });
      expect(res.status).toBe(201);

      const deliveryCalls = fetchSpy.calls.filter(
        ([url]) => url === "https://hooks.example.com/import-should-not-fire"
      );
      expect(deliveryCalls).toHaveLength(0);
    } finally {
      fetchSpy.restore();
    }
  });
});

describe("sourceUid contract", () => {
  it("getTask response includes sourceUid and satisfies the documented OpenAPI TaskDetail schema", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Contract" });
    await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [
        {
          title: "Contract event",
          startDate: "2030-07-01",
          dueDate: "2030-07-02",
          sourceUid: "contract-uid@cal.example.com",
        },
      ],
    });
    const [imported] = await tasksInGroup(groupId);

    const app = new Hono<AppEnv>();
    app.get("/tasks/:taskId", fakeAuth(d1), getTask);
    const res = await app.request(`/tasks/${imported.id}`);
    expect(res.status).toBe(200);
    const body = await res.json<{ task: Record<string, unknown> }>();

    const parsed = taskDetailSchema.safeParse(body.task);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.success).toBe(true);
    expect(body.task.sourceUid).toBe("contract-uid@cal.example.com");
  });

  it("sourceUid is NOT settable via PATCH — updateTaskSchema strips it and the stored value survives", async () => {
    const groupId = await seedTaskGroup(d1, projectId, { name: "Import Immutable" });
    await postImport(importApp(), {
      taskGroupId: groupId,
      tasks: [{ title: "Immutable", sourceUid: "immutable-uid@cal.example.com" }],
    });
    const [imported] = await tasksInGroup(groupId);

    expect(Object.keys(updateTaskSchema.shape)).not.toContain("sourceUid");

    const app = new Hono<AppEnv>();
    app.patch(
      "/tasks/:taskId",
      fakeAuth(d1, TEST_USER, { currentProject: { id: projectId, workspaceId } }),
      validateBody(updateTaskSchema),
      updateTask
    );
    const res = await app.request(
      `/tasks/${imported.id}`,
      jsonRequest("PATCH", `/tasks/${imported.id}`, {
        title: "Renamed",
        sourceUid: "attacker-controlled-uid",
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ task: { title: string; sourceUid: string | null } }>();
    expect(body.task.title).toBe("Renamed");
    expect(body.task.sourceUid).toBe("immutable-uid@cal.example.com");

    const [after] = await tasksInGroup(groupId);
    expect(after.sourceUid).toBe("immutable-uid@cal.example.com");
  });
});
