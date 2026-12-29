/// <reference types="@cloudflare/workers-types" />
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb } from "../../db";
import { webhook } from "../../db/schema/webhook";
import {
  WEBHOOK_EVENT_TYPES,
  type WebhookEventType,
  type WebhookPayloadEnvelope,
} from "../../shared/types/webhook";
import type { AppEnv } from "../env";
import invitationRoutes from "../routes/invitations/invitations.routes";
import projectRoutes from "../routes/projects/projects.routes";
import taskRoutes from "../routes/tasks/tasks.routes";
import workspaceRoutes from "../routes/workspaces/workspaces.routes";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  makeTestUser,
  seedInvitation,
  seedLabel,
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
  type TestUserFixture,
} from "../test-utils";
import type { TelemetryEvent } from "./telemetry/types";
import {
  dispatchWebhook,
  type WebhookEventDescriptor,
  type WebhookTarget,
} from "./webhook-payloads";
import { MAX_WEBHOOKS_PER_WORKSPACE } from "./webhooks";

const MEMBER = makeTestUser("webhook-member", "Webhook Member");
const INVITEE = { ...makeTestUser("webhook-invitee", "Webhook Invitee"), emailVerified: true };
const ALL_EVENTS = JSON.stringify(WEBHOOK_EVENT_TYPES);

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let todoGroupId: string;
let doneGroupId: string;
let tracked: TelemetryEvent[];
const fetchMock = vi.fn<typeof fetch>();

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, TEST_USER);
  await seedUser(d1, MEMBER);
  await seedUser(d1, INVITEE);
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  tracked = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response("OK", { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => {});

  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  await seedWorkspaceMember(d1, workspaceId, MEMBER.id, "member");
  projectId = await seedProject(d1, workspaceId, { name: "Launch" });
  await seedProjectMember(d1, projectId, TEST_USER.id, "admin");
  todoGroupId = await seedTaskGroup(d1, projectId, { name: "To Do", position: "a0" });
  doneGroupId = await seedTaskGroup(d1, projectId, {
    name: "Done",
    isCompletionGroup: true,
    position: "b0",
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createApp(user: TestUserFixture = TEST_USER, database: D1Database = d1) {
  const app = new Hono<AppEnv>();
  app.use("*", fakeAuth(database, user));
  app.use("*", async (c, next) => {
    c.set("telemetry", {
      track: (event) => void tracked.push(event),
      flush: () => Promise.resolve(),
    });
    await next();
  });
  return app;
}

function sentPayloads(): WebhookPayloadEnvelope[] {
  return fetchMock.mock.calls.map(
    ([, init]) => JSON.parse(init?.body as string) as WebhookPayloadEnvelope
  );
}

const calledUrls = () => fetchMock.mock.calls.map(([url]) => url).sort();

const trackedDeliveries = () => tracked.filter((event) => event.type === "webhook_delivery");

describe("dispatchWebhook", () => {
  const created: WebhookEventDescriptor = { event: "task.created", data: { title: "New" } };
  const updated: WebhookEventDescriptor = {
    event: "task.updated",
    data: { title: "New" },
    changes: { title: { from: "Old", to: "New" } },
  };

  function dispatchApp(
    target: WebhookTarget,
    events: WebhookEventDescriptor[],
    database: D1Database = d1
  ) {
    const app = createApp(TEST_USER, database);
    app.post("/dispatch", (c) => {
      dispatchWebhook(c, target, events);
      return c.json({ ok: true });
    });
    return app;
  }

  const dispatchAndSettle = (...args: Parameters<typeof dispatchApp>) =>
    sendAndSettle(dispatchApp(...args), jsonRequest("POST", "/dispatch"));

  it("delivers when there is no ExecutionContext", async () => {
    await seedWebhook(d1, workspaceId, { url: "https://hooks.example.com/no-ctx" });

    await dispatchApp({ workspaceId, projectId }, [created]).request(
      jsonRequest("POST", "/dispatch")
    );

    await vi.waitFor(() => expect(trackedDeliveries()).toHaveLength(1));
    expect(calledUrls()).toEqual(["https://hooks.example.com/no-ctx"]);
  });

  it("sends the documented envelope for project and workspace events", async () => {
    await seedWebhook(d1, workspaceId, { events: ALL_EVENTS });

    await dispatchAndSettle({ workspaceId, projectId }, [updated]);
    await dispatchAndSettle({ workspaceId }, [{ event: "invitation.created", data: { id: "i" } }]);

    const envelope = {
      id: expect.any(String) as string,
      timestamp: expect.any(String) as string,
      workspace: { id: workspaceId, name: "Test Workspace", slug: expect.any(String) as string },
      actor: { id: TEST_USER.id, name: TEST_USER.name, email: TEST_USER.email },
    };
    expect(sentPayloads()).toEqual([
      { ...envelope, ...updated, project: { id: projectId, name: "Launch" } },
      { ...envelope, event: "invitation.created", data: { id: "i" } },
    ]);
  });

  it("reports every delivery to the telemetry sink, failed ones included", async () => {
    const first = await seedWebhook(d1, workspaceId, { events: ALL_EVENTS });
    const second = await seedWebhook(d1, workspaceId, { events: ALL_EVENTS });
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response("no", { status: 500 })));

    await dispatchAndSettle({ workspaceId, projectId }, [created, updated]);

    expect(
      trackedDeliveries()
        .map(({ webhookId, event }) => `${webhookId} ${event}`)
        .sort()
    ).toEqual(
      [first.id, second.id].flatMap((id) => [`${id} task.created`, `${id} task.updated`]).sort()
    );
    expect(trackedDeliveries().filter(({ success }) => !success)).toHaveLength(1);
  });

  it("reads webhooks, workspace, project and actor once however many events it sends", async () => {
    await seedWebhook(d1, workspaceId, { events: ALL_EVENTS });
    const reads: string[] = [];
    const recordingD1 = new Proxy(d1, {
      get(database, property): unknown {
        if (property === "prepare") {
          return (query: string) => {
            const table = /^select .* from "(\w+)"/.exec(query)?.[1];
            if (table) reads.push(table);
            return database.prepare(query);
          };
        }
        const value: unknown = Reflect.get(database, property);
        return typeof value === "function" ? (value.bind(database) as unknown) : value;
      },
    });

    await dispatchAndSettle(
      { workspaceId, projectId },
      [created, updated, created, updated],
      recordingD1
    );

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(reads.sort()).toEqual(["project", "user", "webhook", "workspace"]);
  });

  it("delivers to every webhook of a workspace at its webhook limit", async () => {
    for (let i = 0; i < MAX_WEBHOOKS_PER_WORKSPACE; i++) await seedWebhook(d1, workspaceId);

    await dispatchAndSettle({ workspaceId, projectId }, [created]);

    expect(trackedDeliveries()).toHaveLength(MAX_WEBHOOKS_PER_WORKSPACE);
  });

  describe("who receives an event", () => {
    const WORKSPACE_HOOK = "https://workspace.example.com/hook";
    const PROJECT_HOOK = "https://project.example.com/hook";

    beforeEach(async () => {
      const otherWorkspaceId = await seedWorkspace(d1, TEST_USER.id);
      const otherProjectId = await seedProject(d1, workspaceId);
      const hooks: [string, Parameters<typeof seedWebhook>[2]][] = [
        [workspaceId, { url: WORKSPACE_HOOK }],
        [workspaceId, { url: PROJECT_HOOK, projectId }],
        [workspaceId, { url: "https://other-project.example.com/hook", projectId: otherProjectId }],
        [otherWorkspaceId, { url: "https://other-workspace.example.com/hook" }],
        [workspaceId, { url: "https://inactive.example.com/hook", active: false }],
        [
          workspaceId,
          {
            url: "https://unsubscribed.example.com/hook",
            events: JSON.stringify(["project.created"]),
          },
        ],
      ];
      for (const [owner, opts] of hooks) {
        await seedWebhook(d1, owner, { events: ALL_EVENTS, ...opts });
      }
    });

    it("sends a project event to workspace webhooks and that project's webhooks", async () => {
      await dispatchAndSettle({ workspaceId, projectId }, [created]);
      expect(calledUrls()).toEqual([PROJECT_HOOK, WORKSPACE_HOOK]);
    });

    it("sends a workspace event to workspace webhooks only", async () => {
      await dispatchAndSettle({ workspaceId }, [
        { event: "workspace.member_joined", data: { userId: MEMBER.id } },
      ]);
      expect(calledUrls()).toEqual([WORKSPACE_HOOK]);
    });
  });
});

describe("events sent by the API routes", () => {
  type Scenario = {
    name: string;
    sends: WebhookEventType[];
    as?: TestUserFixture;
    request: () => Request | Promise<Request>;
  };

  function routedApp(user?: TestUserFixture) {
    const app = createApp(user);
    for (const routes of [invitationRoutes, projectRoutes, taskRoutes, workspaceRoutes]) {
      app.route("/", routes);
    }
    return app;
  }

  const seedTodo = () => seedTask(d1, projectId, todoGroupId);

  async function seedRecurringTask() {
    const taskId = await seedTask(d1, projectId, todoGroupId, {
      dueDate: new Date("2026-01-01T00:00:00.000Z"),
    });
    const res = await routedApp().request(
      jsonRequest("PATCH", `/tasks/${taskId}`, {
        recurrenceRule: { frequency: "weekly", interval: 1 },
      })
    );
    expect(res.status).toBe(200);
    return taskId;
  }

  async function seedLabelledTask() {
    const taskId = await seedTodo();
    const labelId = await seedLabel(d1, projectId, "Urgent");
    const res = await sendAndSettle(
      routedApp(),
      jsonRequest("POST", `/tasks/${taskId}/labels`, { labelId })
    );
    expect(res.status).toBe(201);
    return { taskId, labelId };
  }

  const SCENARIOS: Scenario[] = [
    {
      name: "creating a task",
      sends: ["task.created"],
      request: () =>
        jsonRequest("POST", `/projects/${projectId}/tasks`, {
          title: "Task",
          taskGroupId: todoGroupId,
        }),
    },
    {
      name: "assigning a task",
      sends: ["task.assigned", "task.updated"],
      request: async () =>
        jsonRequest("PATCH", `/tasks/${await seedTodo()}`, { assigneeId: TEST_USER.id }),
    },
    {
      name: "unassigning a task",
      sends: ["task.unassigned", "task.updated"],
      request: async () => {
        const taskId = await seedTask(d1, projectId, todoGroupId, { assigneeId: TEST_USER.id });
        return jsonRequest("PATCH", `/tasks/${taskId}`, { assigneeId: null });
      },
    },
    {
      name: "deleting a task",
      sends: ["task.deleted"],
      request: async () => jsonRequest("DELETE", `/tasks/${await seedTodo()}`),
    },
    {
      name: "moving a task into the completion group",
      sends: ["task.completed", "task.moved"],
      request: async () =>
        jsonRequest("PATCH", `/tasks/${await seedTodo()}/move`, {
          taskGroupId: doneGroupId,
          position: "a5",
        }),
    },
    {
      name: "moving a recurring task into the completion group",
      sends: ["task.completed", "task.created", "task.moved"],
      request: async () =>
        jsonRequest("PATCH", `/tasks/${await seedRecurringTask()}/move`, {
          taskGroupId: doneGroupId,
          position: "a5",
        }),
    },
    {
      name: "duplicating a task",
      sends: ["task.created"],
      request: async () => jsonRequest("POST", `/tasks/${await seedTodo()}/duplicate`),
    },
    {
      name: "completing a task",
      sends: ["task.completed", "task.moved"],
      request: async () => jsonRequest("POST", `/tasks/${await seedTodo()}/complete`),
    },
    {
      name: "completing a recurring task",
      sends: ["task.completed", "task.created", "task.moved"],
      request: async () => jsonRequest("POST", `/tasks/${await seedRecurringTask()}/complete`),
    },
    {
      name: "reopening a recurring task whose next occurrence is untouched",
      sends: ["task.deleted", "task.moved", "task.uncompleted"],
      request: async () => {
        const taskId = await seedRecurringTask();
        const res = await sendAndSettle(
          routedApp(),
          jsonRequest("POST", `/tasks/${taskId}/complete`)
        );
        expect(res.status).toBe(200);
        return jsonRequest("POST", `/tasks/${taskId}/uncomplete`);
      },
    },
    {
      name: "commenting on a task",
      sends: ["task.comment_created"],
      request: async () =>
        jsonRequest("POST", `/tasks/${await seedTodo()}/comments`, { body: "Hello" }),
    },
    {
      name: "adding a label to a task",
      sends: ["task.label_added"],
      request: async () =>
        jsonRequest("POST", `/tasks/${await seedTodo()}/labels`, {
          labelId: await seedLabel(d1, projectId, "Urgent"),
        }),
    },
    {
      name: "removing a label from a task",
      sends: ["task.label_removed"],
      request: async () => {
        const { taskId, labelId } = await seedLabelledTask();
        return jsonRequest("DELETE", `/tasks/${taskId}/labels/${labelId}`);
      },
    },
    {
      name: "creating a project",
      sends: ["project.created"],
      request: () =>
        jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Project" }),
    },
    {
      name: "duplicating a project",
      sends: ["project.created"],
      request: () => jsonRequest("POST", `/projects/${projectId}/duplicate`, {}),
    },
    {
      name: "archiving a project",
      sends: ["project.archived", "project.updated"],
      request: () => jsonRequest("PATCH", `/projects/${projectId}`, { status: "archived" }),
    },
    {
      name: "deleting a project",
      sends: ["project.deleted"],
      request: () => jsonRequest("DELETE", `/projects/${projectId}`),
    },
    {
      name: "adding a project member",
      sends: ["project.member_added"],
      request: () =>
        jsonRequest("POST", `/projects/${projectId}/members`, {
          userId: MEMBER.id,
          role: "member",
        }),
    },
    {
      name: "changing a project member's role",
      sends: ["project.member_role_changed"],
      request: async () => {
        await seedProjectMember(d1, projectId, MEMBER.id, "member");
        return jsonRequest("PATCH", `/projects/${projectId}/members/${MEMBER.id}`, {
          role: "viewer",
        });
      },
    },
    {
      name: "removing a project member",
      sends: ["project.member_removed"],
      request: async () => {
        await seedProjectMember(d1, projectId, MEMBER.id, "member");
        return jsonRequest("DELETE", `/projects/${projectId}/members/${MEMBER.id}`);
      },
    },
    {
      name: "changing a workspace member's role",
      sends: ["workspace.member_role_changed"],
      request: () =>
        jsonRequest("PATCH", `/workspaces/${workspaceId}/members/${MEMBER.id}`, { role: "admin" }),
    },
    {
      name: "removing a workspace member",
      sends: ["workspace.member_removed"],
      request: () => jsonRequest("DELETE", `/workspaces/${workspaceId}/members/${MEMBER.id}`),
    },
    {
      name: "inviting someone",
      sends: ["invitation.created"],
      request: () =>
        jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
          email: "someone@example.com",
          role: "member",
        }),
    },
    {
      name: "revoking an invitation",
      sends: ["invitation.revoked"],
      request: async () => {
        const id = await seedInvitation(d1, workspaceId, { invitedBy: TEST_USER.id });
        return jsonRequest("DELETE", `/workspaces/${workspaceId}/invitations/${id}`);
      },
    },
    {
      name: "accepting an invitation",
      sends: ["invitation.accepted", "workspace.member_joined"],
      as: INVITEE,
      request: async () => {
        const invitationId = await seedInvitation(d1, workspaceId, {
          email: INVITEE.email,
          invitedBy: TEST_USER.id,
        });
        return jsonRequest("POST", "/invitations/accept", { invitationId });
      },
    },
  ];

  it.each(SCENARIOS)("$name sends $sends", async ({ sends, as, request }) => {
    const req = await request();
    await seedWebhook(d1, workspaceId, { events: ALL_EVENTS });

    const res = await sendAndSettle(routedApp(as), req);

    expect(res.ok).toBe(true);
    expect(
      sentPayloads()
        .map(({ event }) => event)
        .sort()
    ).toEqual(sends);
    expect(
      trackedDeliveries()
        .map(({ event }) => event)
        .sort()
    ).toEqual(sends);
  });

  it("has a scenario for every event type", () => {
    expect(new Set(SCENARIOS.flatMap(({ sends }) => sends))).toEqual(new Set(WEBHOOK_EVENT_TYPES));
  });

  it("removes an archived project's own webhooks without sending to them", async () => {
    await seedWebhook(d1, workspaceId, { url: "https://a.example.com/hook", events: ALL_EVENTS });
    await seedWebhook(d1, workspaceId, {
      url: "https://b.example.com/hook",
      events: ALL_EVENTS,
      projectId,
    });

    await sendAndSettle(
      routedApp(),
      jsonRequest("PATCH", `/projects/${projectId}`, { status: "archived" })
    );

    expect(calledUrls()).toEqual(["https://a.example.com/hook", "https://a.example.com/hook"]);
    expect(
      await createDb(d1).select().from(webhook).where(eq(webhook.projectId, projectId))
    ).toEqual([]);
  });
});
