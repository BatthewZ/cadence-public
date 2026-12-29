/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  createTestD1WithR2,
  documentedApi,
  fakeAuth,
  fakeCoverPngFile,
  installFetchSpy,
  itRepliesAsDeclared,
  makeTestUser,
  type ReplyCase,
  requestFor,
  sampleUnsplashPayload,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWebhookDelivery,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import projectRoutes from "./projects.routes";

const OWNER = makeTestUser("owner", "Owner");
const VIEWER = makeTestUser("viewer", "Viewer");
const HURRIED = makeTestUser("hurried", "Hurried");
const LEFT = makeTestUser("left", "Left the workspace");

const MAX_LABELS = 50;
const STATE = { tab: "board", params: { priority: "high,urgent", fromTheFuture: "kept" } };
const HOOK = { name: "Kites", url: "https://example.com/kites", events: ["task.created"] };

type Sender = "owner" | "viewer" | "hurried" | "withoutServices" | "withFullStorage";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;

let d1: D1Database;
let dispose: () => Promise<void>;
let restoreFetch: () => void;
let fullProjectId: string;
let here: Record<
  "workspaceId" | "projectId" | "userId" | "labelId" | "webhookId" | "viewId",
  string
>;

beforeAll(async () => {
  vi.stubGlobal("caches", {});
  let storage: R2Bucket;
  ({ d1, storage, dispose } = await createTestD1WithR2());
  ({ restore: restoreFetch } = installFetchSpy());
  for (const user of [OWNER, VIEWER, HURRIED, LEFT]) await seedUser(d1, user);

  const workspaceId = await seedWorkspace(d1, OWNER.id);
  for (const { id } of [VIEWER, HURRIED]) await seedWorkspaceMember(d1, workspaceId, id);
  const projectId = await seedProject(d1, workspaceId, {
    name: 'Kites "and" string',
    coverUnsplash: sampleUnsplashPayload(),
  });
  await seedProjectMember(d1, projectId, VIEWER.id, "viewer");
  await seedProjectMember(d1, projectId, HURRIED.id, "admin");
  await seedProjectMember(d1, projectId, LEFT.id, "member");
  const taskGroupId = await seedTaskGroup(d1, projectId);
  await seedTask(d1, projectId, taskGroupId, { title: "=Fly", cost: 1050 });

  const fullWorkspaceId = await seedWorkspace(d1, OWNER.id);
  fullProjectId = await seedProject(d1, fullWorkspaceId);
  for (let n = 0; n < MAX_LABELS; n++) await seedLabel(d1, fullProjectId, `label ${n}`);

  const services = { STORAGE: storage, UNSPLASH_ACCESS_KEY: "key" };
  const fullStorage = { put: () => Promise.reject(new Error("R2 is full")) };
  const as = (user: typeof OWNER, env: Record<string, unknown> = services) =>
    documentedApi(projectRoutes, fakeAuth(d1, user, { env }));
  send.owner = as(OWNER);
  send.viewer = as(VIEWER);
  send.hurried = as(HURRIED);
  send.withoutServices = as(OWNER, {});
  send.withFullStorage = as(OWNER, { ...services, STORAGE: fullStorage });

  const { id: webhookId } = await seedWebhook(d1, workspaceId, { name: "Wind", projectId });
  await seedWebhookDelivery(d1, webhookId);
  here = {
    workspaceId,
    projectId,
    userId: VIEWER.id,
    labelId: await seedLabel(d1, projectId, "Bug"),
    webhookId,
    viewId: "",
  };
  here.viewId = await saveView("owner", "Urgent");
});

afterAll(async () => {
  restoreFetch();
  vi.unstubAllGlobals();
  await dispose();
});

const formWith = (file?: File) => {
  const form = new FormData();
  if (file) form.set("file", file);
  return form;
};

async function saveView(as: Sender, name: string) {
  const { body } = await send[as]<{ view: { id: string } }>(
    requestFor("POST /projects/{projectId}/views 201", {
      params: here,
      body: { name, state: STATE },
    })
  );
  return body.view.id;
}

const newProject = async (options?: Parameters<typeof seedProject>[2]) => ({
  projectId: await seedProject(d1, here.workspaceId, options),
});

async function newProjectWithViewer() {
  const params = await newProject();
  await seedProjectMember(d1, params.projectId, VIEWER.id, "viewer");
  return params;
}

async function projectWithUploadedCover() {
  const params = await newProject();
  await send.owner(
    requestFor("PUT /projects/{projectId}/cover 200", {
      params,
      body: formWith(fakeCoverPngFile()),
    })
  );
  return params;
}

async function projectWhoseCoverCannotBeSaved() {
  const params = await newProject();
  await d1
    .prepare(
      `CREATE TRIGGER refuse_cover BEFORE UPDATE OF cover_unsplash ON project WHEN OLD.id = '${params.projectId}' BEGIN SELECT RAISE(ABORT, 'refused'); END`
    )
    .run();
  return params;
}

async function memberWhoseRoleChangesMeanwhile() {
  const params = await newProjectWithViewer();
  await d1
    .prepare(
      `CREATE TRIGGER lose_role_race BEFORE UPDATE OF role ON project_member WHEN OLD.projectId = '${params.projectId}' BEGIN SELECT RAISE(IGNORE); END`
    )
    .run();
  return params;
}

const newWebhook = async (options?: Parameters<typeof seedWebhook>[2]) => ({
  webhookId: (await seedWebhook(d1, here.workspaceId, { projectId: here.projectId, ...options }))
    .id,
});

const invalid = (path: string) => ({ error: "Validation failed", details: [{ path }] });
const some = (fields: object) => expect.objectContaining(fields) as unknown;
const including = (fields: object) => expect.arrayContaining([some(fields)]) as unknown;

const NO_STORAGE = { error: "File storage is not configured" };
const NO_WORKSPACE_EVENTS = {
  error: "Project-scoped webhooks cannot subscribe to workspace or invitation events",
};

const cases: ReplyCase<Sender>[] = [
  [
    "GET /workspaces/{workspaceId}/projects 200",
    "with member and group counts",
    () => ({}),
    {
      projects: including({
        name: 'Kites "and" string',
        memberCount: 3,
        taskGroupCount: 1,
        coverUnsplash: some({ id: "photo-1" }),
      }),
    },
  ],
  [
    "POST /workspaces/{workspaceId}/projects 201",
    "with only a name",
    () => ({ body: { name: "Boats" } }),
    { project: { name: "Boats", status: "active", budget: null, autoAssignCreator: false } },
  ],
  [
    "GET /projects/{projectId} 200",
    "for a viewer",
    () => ({ as: "viewer" }),
    { project: { name: 'Kites "and" string', coverImageKey: null } },
  ],
  [
    "PATCH /projects/{projectId} 200",
    "archiving it",
    async () => ({
      params: await newProject(),
      body: { status: "archived", theme: "ocean", budget: 5000 },
    }),
    { project: { status: "archived", theme: "ocean", budget: 5000 } },
  ],
  [
    "PATCH /projects/{projectId} 400",
    "for an unknown status",
    () => ({ body: { status: "paused" } }),
    invalid("status"),
  ],
  [
    "DELETE /projects/{projectId} 200",
    "for the owner",
    async () => ({ params: await newProject() }),
    { ok: true },
  ],
  [
    "GET /projects/{projectId}/freshness 200",
    "without tasks or groups",
    async () => ({ params: await newProject() }),
    { freshness: { tasks: null, taskGroups: null, taskCount: 0 } },
  ],
  ["GET /projects/{projectId}/export/csv 200", "for a viewer", () => ({ as: "viewer" })],
  [
    "PATCH /projects/{projectId}/reorder 200",
    "to a new position",
    async () => ({ params: await newProject(), body: { position: "a5" } }),
    { project: { position: "a5" } },
  ],
  [
    "POST /projects/{projectId}/duplicate 201",
    "leaving out a member who left the workspace",
    () => ({ body: { includeMembers: true } }),
    {
      project: { name: 'Kites "and" string (copy)', coverUnsplash: null },
      skippedMemberIds: [LEFT.id],
    },
  ],
  [
    "PUT /projects/{projectId}/cover 200",
    "for a PNG",
    async () => ({ params: await newProject(), body: formWith(fakeCoverPngFile()) }),
    { upload: { mimeType: "image/png" }, coverUnsplash: null },
  ],
  [
    "PUT /projects/{projectId}/cover 400",
    "without a file",
    () => ({ body: formWith() }),
    { error: "No file provided" },
  ],
  [
    "PUT /projects/{projectId}/cover 500",
    "when storage refuses the file",
    () => ({ as: "withFullStorage", body: formWith(fakeCoverPngFile()) }),
    { error: "Failed to upload file" },
  ],
  [
    "PUT /projects/{projectId}/cover 503",
    "without storage",
    () => ({ as: "withoutServices" }),
    NO_STORAGE,
  ],
  [
    "PUT /projects/{projectId}/cover/unsplash 200",
    "for a photo",
    async () => ({ params: await newProject(), body: sampleUnsplashPayload("photo-2") }),
    { coverImageKey: null, coverUnsplash: { id: "photo-2" } },
  ],
  [
    "PUT /projects/{projectId}/cover/unsplash 500",
    "when the project can't be saved",
    async () => ({
      params: await projectWhoseCoverCannotBeSaved(),
      body: sampleUnsplashPayload(),
    }),
    { error: "Failed to apply cover" },
  ],
  [
    "DELETE /projects/{projectId}/cover 200",
    "for an uploaded cover",
    async () => ({ params: await projectWithUploadedCover() }),
    { ok: true },
  ],
  [
    "DELETE /projects/{projectId}/cover 503",
    "for an uploaded cover without storage",
    async () => ({ as: "withoutServices", params: await projectWithUploadedCover() }),
    NO_STORAGE,
  ],
  [
    "GET /projects/{projectId}/members 200",
    "for a viewer",
    () => ({ as: "viewer" }),
    { members: including({ userId: VIEWER.id, role: "viewer", user: some({ name: "Viewer" }) }) },
  ],
  [
    "POST /projects/{projectId}/members 201",
    "for someone in the workspace",
    async () => ({ params: await newProject(), body: { userId: VIEWER.id, role: "member" } }),
    { member: { userId: VIEWER.id, role: "member" } },
  ],
  [
    "PATCH /projects/{projectId}/members/{userId} 200",
    "to another role",
    async () => ({ params: await newProjectWithViewer(), body: { role: "admin" } }),
    { member: { userId: VIEWER.id, role: "admin" } },
  ],
  [
    "PATCH /projects/{projectId}/members/{userId} 409",
    "when the role changes meanwhile",
    async () => ({ params: await memberWhoseRoleChangesMeanwhile(), body: { role: "admin" } }),
    { error: "This member's role changed while you were editing. Please retry." },
  ],
  [
    "DELETE /projects/{projectId}/members/{userId} 200",
    "for a member",
    async () => ({ params: await newProjectWithViewer() }),
    { ok: true },
  ],
  [
    "GET /projects/{projectId}/labels 200",
    "with task counts",
    () => ({}),
    { labels: including({ name: "Bug", taskCount: 0 }) },
  ],
  [
    "GET /workspaces/{workspaceId}/labels 200",
    "with names and colors",
    () => ({}),
    { labels: including({ name: "Bug" }) },
  ],
  [
    "POST /projects/{projectId}/labels 201",
    "with an id",
    async () => ({
      params: await newProject(),
      body: { id: crypto.randomUUID(), name: " Wind ", color: "#ef4444" },
    }),
    { label: { name: "Wind", color: "#ef4444" } },
  ],
  [
    "POST /projects/{projectId}/labels 400",
    "at the limit",
    () => ({ params: { projectId: fullProjectId }, body: { name: "More", color: "#ef4444" } }),
    { error: "Maximum of 50 labels per project reached" },
  ],
  [
    "PATCH /projects/{projectId}/labels/{labelId} 200",
    "with a new color",
    () => ({ body: { color: "#22c55e" } }),
    { label: { name: "Bug", color: "#22c55e" } },
  ],
  [
    "PATCH /projects/{projectId}/labels/{labelId} 200",
    "without changes",
    () => ({ body: {} }),
    { label: { name: "Bug" } },
  ],
  [
    "DELETE /projects/{projectId}/labels/{labelId} 200",
    "for the owner",
    async () => ({ params: { labelId: await seedLabel(d1, here.projectId, "Old") } }),
    { ok: true, deletedId: expect.any(String) as unknown },
  ],
  [
    "GET /projects/{projectId}/webhooks 200",
    "with this project's webhooks",
    () => ({}),
    { webhooks: including({ name: "Wind" }) },
  ],
  [
    "POST /projects/{projectId}/webhooks 201",
    "with its secret",
    () => ({ body: HOOK }),
    { webhook: { name: "Kites", secret: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown } },
  ],
  [
    "POST /projects/{projectId}/webhooks 400",
    "for workspace events",
    () => ({ body: { ...HOOK, events: ["invitation.created"] } }),
    NO_WORKSPACE_EVENTS,
  ],
  [
    "GET /projects/{projectId}/webhooks/{webhookId} 200",
    "with its deliveries",
    () => ({}),
    { webhook: { name: "Wind" }, deliveries: [{ event: "task.created", success: true }] },
  ],
  [
    "PATCH /projects/{projectId}/webhooks/{webhookId} 200",
    "with a new secret",
    async () => ({ params: await newWebhook(), body: { regenerateSecret: true } }),
    { webhook: { secret: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown } },
  ],
  [
    "PATCH /projects/{projectId}/webhooks/{webhookId} 400",
    "for workspace events",
    () => ({ body: { events: ["invitation.created"] } }),
    NO_WORKSPACE_EVENTS,
  ],
  [
    "DELETE /projects/{projectId}/webhooks/{webhookId} 204",
    "for a webhook",
    async () => ({ params: await newWebhook() }),
  ],
  [
    "POST /projects/{projectId}/webhooks/{webhookId}/test 200",
    "for a webhook",
    async () => ({ params: await newWebhook() }),
    { delivery: { success: true, statusCode: 200, response: "{}" } },
  ],
  [
    "GET /projects/{projectId}/views 200",
    "with the caller's own",
    () => ({}),
    { views: including({ name: "Urgent", creatorId: OWNER.id, state: STATE }) },
  ],
  [
    "POST /projects/{projectId}/views 201",
    "for a viewer, with an id",
    () => ({
      as: "viewer",
      body: { id: crypto.randomUUID(), name: "Mine", state: STATE },
    }),
    { view: { name: "Mine", creatorId: VIEWER.id, state: STATE } },
  ],
  [
    "PATCH /projects/{projectId}/views/{viewId} 200",
    "with a new state",
    async () => ({
      params: { viewId: await saveView("owner", "Changing") },
      body: { state: { tab: "timeline", params: {} } },
    }),
    { view: { name: "Changing", state: { tab: "timeline", params: {} } } },
  ],
  [
    "PATCH /projects/{projectId}/views/{viewId} 200",
    "without changes",
    () => ({ body: {} }),
    { view: { name: "Urgent" } },
  ],
  [
    "DELETE /projects/{projectId}/views/{viewId} 200",
    "for your own",
    async () => ({ params: { viewId: await saveView("owner", "Old") } }),
    { ok: true, deletedId: expect.any(String) as unknown },
  ],
];

const CSV = "GET /projects/{projectId}/export/csv";
const COVER = "PUT /projects/{projectId}/cover";
const HOOKS = "/projects/{projectId}/webhooks";

describe("project replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: projectRoutes,
    send,
    here: () => here,
    cases,
    limits: {
      as: "hurried",
      params: { webhookId: "gone" },
      shared: [
        [[`${CSV} 429`], 30],
        [[`${COVER} 429`], 10],
        [[`${COVER}/unsplash 429`], 10],
        [[`GET ${HOOKS} 429`], 60],
        [[`GET ${HOOKS}/{webhookId} 429`], 60],
        [[`POST ${HOOKS} 429`], 20],
        [[`PATCH ${HOOKS}/{webhookId} 429`], 20],
        [[`DELETE ${HOOKS}/{webhookId} 429`], 20],
        [[`POST ${HOOKS}/{webhookId}/test 429`], 5],
      ],
    },
  });

  it("keeps quotes in a project's name out of the CSV file's name", async () => {
    const { response } = await send.viewer(requestFor(CSV, { params: here }));
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="Kites _and_ string.csv"'
    );
  });

  it("sends project freshness in milliseconds, and tasks and groups in seconds", async () => {
    const { body } = await send.owner<{ freshness: Record<string, number> }>(
      requestFor("GET /projects/{projectId}/freshness", { params: here })
    );
    const { project, tasks, taskGroups } = body.freshness;
    for (const ms of [project, tasks * 1000, taskGroups * 1000]) {
      expect(Math.abs(ms - Date.now())).toBeLessThan(600_000);
    }
  });
});
