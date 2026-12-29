/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  WEBHOOK_EVENT_TYPES,
  type WebhookEventType,
  type WebhookPayloadEnvelope,
} from "../../shared/types/webhook";
import type { AppEnv } from "../env";
import {
  createTestD1,
  fakeAuth,
  jsonRequest,
  makeTestUser,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  sendAndSettle,
  type TestUserFixture,
} from "../test-utils";
import api from "./index";

const OWNER = makeTestUser("emission-owner", "Owner");
const VIEWER = makeTestUser("emission-viewer", "Viewer");

let d1: D1Database;
let dispose: () => Promise<void>;
let ids: Record<"workspace" | "project" | "archived" | "todo" | "done" | "task", string>;
const fetchMock = vi.fn<typeof fetch>();

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const person of [OWNER, VIEWER]) await seedUser(d1, person);
});

afterAll(() => dispose());

beforeEach(async () => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response("OK")));
  vi.stubGlobal("fetch", fetchMock);

  const workspace = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspace, VIEWER.id);
  const project = await seedProject(d1, workspace);
  await seedProjectMember(d1, project, VIEWER.id, "viewer");
  const archived = await seedProject(d1, workspace, { status: "archived" });
  const todo = await seedTaskGroup(d1, project, { position: "a0" });
  const done = await seedTaskGroup(d1, project, { position: "a1", isCompletionGroup: true });
  const task = await seedTask(d1, project, todo, { title: "Task", assigneeId: OWNER.id });
  await seedWebhook(d1, workspace, { events: JSON.stringify(WEBHOOK_EVENT_TYPES) });
  ids = { workspace, project, archived, todo, done, task };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function eventsSentBy(request: Request, user: TestUserFixture = OWNER) {
  const app = new Hono<AppEnv>().use("*", fakeAuth(d1, user)).route("/", api);
  const { status } = await sendAndSettle(app, request);
  const events = fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(init?.body as string) as WebhookPayloadEnvelope).event
  );
  return { status, events };
}

interface AcceptedWrite {
  write: string;
  request: () => Request;
  events: WebhookEventType[];
}

it.each<AcceptedWrite>([
  {
    write: "renaming a task",
    request: () => jsonRequest("PATCH", `/tasks/${ids.task}`, { title: "Renamed" }),
    events: ["task.updated"],
  },
  {
    write: "assigning a task to the person who already has it",
    request: () => jsonRequest("PATCH", `/tasks/${ids.task}`, { assigneeId: OWNER.id }),
    events: ["task.updated"],
  },
  {
    write: "renaming a project",
    request: () => jsonRequest("PATCH", `/projects/${ids.project}`, { name: "Renamed" }),
    events: ["project.updated"],
  },
  {
    write: "archiving an archived project",
    request: () => jsonRequest("PATCH", `/projects/${ids.archived}`, { status: "archived" }),
    events: ["project.updated"],
  },
  {
    write: "giving a project member the role they have",
    request: () =>
      jsonRequest("PATCH", `/projects/${ids.project}/members/${VIEWER.id}`, { role: "viewer" }),
    events: [],
  },
  {
    write: "giving a workspace member the role they have",
    request: () =>
      jsonRequest("PATCH", `/workspaces/${ids.workspace}/members/${VIEWER.id}`, { role: "member" }),
    events: [],
  },
])("$write sends $events and nothing more", async ({ request, events }) => {
  expect(await eventsSentBy(request())).toEqual({ status: 200, events });
});

it.each([
  {
    write: "completing a task",
    request: () => jsonRequest("POST", `/tasks/${ids.task}/complete`),
  },
  {
    write: "dragging a task into Done",
    request: () =>
      jsonRequest("PATCH", `/tasks/${ids.task}/move`, { taskGroupId: ids.done, position: "a5" }),
  },
  { write: "deleting a task", request: () => jsonRequest("DELETE", `/tasks/${ids.task}`) },
  {
    write: "archiving a project",
    request: () => jsonRequest("PATCH", `/projects/${ids.project}`, { status: "archived" }),
  },
  {
    write: "inviting someone",
    request: () =>
      jsonRequest("POST", `/workspaces/${ids.workspace}/invitations`, {
        email: "someone@example.com",
        role: "member",
      }),
  },
])("$write sends nothing when a viewer is refused", async ({ request }) => {
  expect(await eventsSentBy(request(), VIEWER)).toEqual({ status: 403, events: [] });
});
