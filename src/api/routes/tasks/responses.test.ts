/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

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
  seedComment,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import taskRoutes from "./tasks.routes";

const OWNER = makeTestUser("owner", "Owner");
const VIEWER = makeTestUser("viewer", "Viewer");
const HURRIED = makeTestUser("hurried", "Hurried");

const WEEKLY = { frequency: "weekly", interval: 1, daysOfWeek: [2], endDate: "2031-01-01" };

type Sender = "owner" | "viewer" | "hurried" | "withoutServices" | "withFullStorage";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;

let d1: D1Database;
let dispose: () => Promise<void>;
let restoreFetch: () => void;
let doneGroupId: string;
let here: Record<
  "projectId" | "taskGroupId" | "taskId" | "subtaskId" | "commentId" | "labelId" | "attachmentId",
  string
>;

beforeAll(async () => {
  let storage: R2Bucket;
  ({ d1, storage, dispose } = await createTestD1WithR2());
  ({ restore: restoreFetch } = installFetchSpy());
  for (const user of [OWNER, VIEWER, HURRIED]) await seedUser(d1, user);

  const workspaceId = await seedWorkspace(d1, OWNER.id);
  const projectId = await seedProject(d1, workspaceId);
  await seedWorkspaceMember(d1, workspaceId, VIEWER.id, "member");
  await seedProjectMember(d1, projectId, VIEWER.id, "viewer");
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id, "member");
  await seedProjectMember(d1, projectId, HURRIED.id, "member");

  const taskGroupId = await seedTaskGroup(d1, projectId, { name: "To Do" });
  doneGroupId = await seedTaskGroup(d1, projectId, { name: "Done", isCompletionGroup: true });
  const taskId = await seedTask(d1, projectId, taskGroupId, {
    title: "Fly the kite",
    description: "On the beach",
    assigneeId: VIEWER.id,
    coverUnsplash: sampleUnsplashPayload(),
  });

  const services = { STORAGE: storage, UNSPLASH_ACCESS_KEY: "key" };
  const fullStorage = { put: () => Promise.reject(new Error("R2 is full")) };
  const as = (user: typeof OWNER, env: Record<string, unknown> = services) =>
    documentedApi(taskRoutes, fakeAuth(d1, user, { env }));
  send.owner = as(OWNER);
  send.viewer = as(VIEWER);
  send.hurried = as(HURRIED);
  send.withoutServices = as(OWNER, {});
  send.withFullStorage = as(OWNER, { ...services, STORAGE: fullStorage });

  here = {
    projectId,
    taskGroupId,
    taskId,
    subtaskId: await seedSubtask(d1, taskId),
    commentId: await seedComment(d1, taskId, OWNER.id),
    labelId: await seedLabel(d1, projectId, "wind"),
    attachmentId: "",
  };
  await label(taskId);
  here.attachmentId = await attach(taskId);
});

afterAll(async () => {
  restoreFetch();
  await dispose();
});

const formWith = (file?: File) => {
  const form = new FormData();
  if (file) form.set("file", file);
  return form;
};

const newTask = (options?: Parameters<typeof seedTask>[3]) =>
  seedTask(d1, here.projectId, here.taskGroupId, options);

async function label(taskId: string) {
  const { labelId } = here;
  await send.owner(
    requestFor("POST /tasks/{taskId}/labels 201", { params: { taskId }, body: { labelId } })
  );
}

async function attach(taskId: string) {
  const { body } = await send.owner<{ attachment: { id: string } }>(
    requestFor("POST /tasks/{taskId}/attachments 201", {
      params: { taskId },
      body: formWith(new File(["wind notes"], "notes.txt", { type: "text/plain" })),
    })
  );
  return body.attachment.id;
}

async function newRecurringTask() {
  const { taskGroupId, projectId } = here;
  const { body } = await send.owner<{ task: { id: string } }>(
    requestFor("POST /projects/{projectId}/tasks 201", {
      params: { projectId },
      body: { taskGroupId, title: "Check the string", recurrenceRule: WEEKLY },
    })
  );
  await seedSubtask(d1, body.task.id, { completed: true });
  await label(body.task.id);
  return body.task.id;
}

async function completed(taskId: string) {
  await send.owner(requestFor("POST /tasks/{taskId}/complete 200", { params: { taskId } }));
  return taskId;
}

async function uploadCover(taskId: string) {
  await send.owner(
    requestFor("PUT /tasks/{taskId}/cover 200", {
      params: { taskId },
      body: formWith(fakeCoverPngFile()),
    })
  );
  return taskId;
}

async function taskWhoseCoverCannotBeSaved() {
  const taskId = await newTask();
  await d1
    .prepare(
      `CREATE TRIGGER refuse_cover BEFORE UPDATE OF cover_unsplash ON task WHEN OLD.id = '${taskId}' BEGIN SELECT RAISE(ABORT, 'refused'); END`
    )
    .run();
  return taskId;
}

const invalid = (path: string) => ({ error: "Validation failed", details: [{ path }] });
const some = (fields: object) => expect.objectContaining(fields) as unknown;
const including = (fields: object) => expect.arrayContaining([some(fields)]) as unknown;

const COPIED = { subtaskCount: 1, subtaskCompletedCount: 0, commentCount: 0, labels: [{}] };
const NO_FILE = { error: "No file provided" };
const NO_STORAGE = { error: "File storage is not configured" };
const NOT_SAVED = { error: "Failed to upload file" };

const cases: ReplyCase<Sender>[] = [
  [
    "GET /projects/{projectId}/tasks 200",
    "with subtasks and a filter",
    () => ({ as: "viewer", query: `include=subtasks&completed=false&labelId=${here.labelId}` }),
    { tasks: including({ title: "Fly the kite", labels: [some({ name: "wind" })] }) },
  ],
  [
    "GET /projects/{projectId}/tasks 400",
    "for an unknown filter value",
    () => ({ query: "completed=maybe" }),
    invalid("completed"),
  ],
  [
    "GET /tasks/{taskId} 200",
    "for a viewer",
    () => ({ as: "viewer" }),
    { task: { title: "Fly the kite", subtasks: [{}], labels: [{ name: "wind" }] } },
  ],
  [
    "POST /projects/{projectId}/tasks 201",
    "assigned to someone else",
    () => ({
      body: {
        id: crypto.randomUUID(),
        taskGroupId: here.taskGroupId,
        title: "Mend the tail",
        assigneeId: VIEWER.id,
        startDate: "2030-03-01",
        dueDate: "2030-03-10",
      },
    }),
    { task: { assigneeName: "Viewer", dueDate: "2030-03-10T00:00:00.000Z" } },
  ],
  [
    "POST /projects/{projectId}/tasks/import 201",
    "skipping a repeated event",
    () => ({
      body: {
        taskGroupId: here.taskGroupId,
        tasks: [
          { title: "Festival", dueDate: "2030-05-01", sourceUid: "festival@example.com" },
          { title: "Festival", dueDate: "2030-05-01", sourceUid: "festival@example.com" },
        ],
      },
    }),
    { created: 1, skipped: 1, total: 2 },
  ],
  [
    "PATCH /tasks/{taskId} 200",
    "setting a recurrence",
    async () => ({
      params: { taskId: await newTask() },
      body: { priority: "high", dueDate: "2030-03-10", recurrenceRule: WEEKLY },
    }),
    { task: { priority: "high", recurrenceRule: WEEKLY } },
  ],
  [
    "DELETE /tasks/{taskId} 200",
    "for the owner",
    async () => ({ params: { taskId: await newTask() } }),
    { ok: true },
  ],
  [
    "PATCH /tasks/{taskId}/move 200",
    "completing a recurring task",
    async () => ({
      params: { taskId: await newRecurringTask() },
      body: { taskGroupId: doneGroupId, position: "zz1" },
    }),
    { task: { completed: true }, nextRecurringTask: COPIED, removedRecurringTaskId: null },
  ],
  [
    "POST /tasks/{taskId}/duplicate 201",
    "copying labels, subtasks and recurrence",
    async () => ({ params: { taskId: await newRecurringTask() } }),
    { task: { title: "Check the string (copy)", recurrenceRule: WEEKLY, ...COPIED } },
  ],
  [
    "POST /tasks/{taskId}/complete 200",
    "for a recurring task",
    async () => ({ params: { taskId: await newRecurringTask() } }),
    { task: { completed: true, completedBy: OWNER.id }, nextRecurringTask: COPIED },
  ],
  [
    "POST /tasks/{taskId}/uncomplete 200",
    "for a recurring task",
    async () => ({ params: { taskId: await completed(await newRecurringTask()) } }),
    { task: { completed: false }, removedRecurringTaskId: expect.any(String) as unknown },
  ],
  [
    "GET /tasks/{taskId}/activity 200",
    "with a next page",
    () => ({ query: "limit=1" }),
    {
      activities: [{ actorName: "Owner", apiTokenId: null }],
      nextCursor: expect.any(String) as unknown,
    },
  ],
  [
    "PUT /tasks/{taskId}/cover 200",
    "for a PNG",
    async () => ({ params: { taskId: await newTask() }, body: formWith(fakeCoverPngFile()) }),
    { upload: { mimeType: "image/png" }, coverUnsplash: null },
  ],
  ["PUT /tasks/{taskId}/cover 400", "without a file", () => ({ body: formWith() }), NO_FILE],
  [
    "PUT /tasks/{taskId}/cover 500",
    "when storage refuses the file",
    () => ({ as: "withFullStorage", body: formWith(fakeCoverPngFile()) }),
    NOT_SAVED,
  ],
  [
    "PUT /tasks/{taskId}/cover 503",
    "without storage",
    () => ({ as: "withoutServices" }),
    NO_STORAGE,
  ],
  [
    "PUT /tasks/{taskId}/cover/unsplash 200",
    "for a photo",
    async () => ({ params: { taskId: await newTask() }, body: sampleUnsplashPayload("photo-2") }),
    { coverImageKey: null, coverUnsplash: { id: "photo-2" } },
  ],
  [
    "PUT /tasks/{taskId}/cover/unsplash 500",
    "when the task can't be saved",
    async () => ({
      params: { taskId: await taskWhoseCoverCannotBeSaved() },
      body: sampleUnsplashPayload(),
    }),
    { error: "Failed to apply cover" },
  ],
  [
    "DELETE /tasks/{taskId}/cover 200",
    "for an uploaded cover",
    async () => ({ params: { taskId: await uploadCover(await newTask()) } }),
    { ok: true },
  ],
  [
    "DELETE /tasks/{taskId}/cover 503",
    "for an uploaded cover without storage",
    async () => ({
      as: "withoutServices",
      params: { taskId: await uploadCover(await newTask()) },
    }),
    NO_STORAGE,
  ],
  [
    "POST /tasks/{taskId}/subtasks 201",
    "with an id",
    async () => ({
      params: { taskId: await newTask() },
      body: { id: crypto.randomUUID(), title: "Knot it" },
    }),
    { subtask: { title: "Knot it", completed: false } },
  ],
  [
    "PATCH /subtasks/{subtaskId} 200",
    "completing and moving it",
    async () => ({
      params: { subtaskId: await seedSubtask(d1, await newTask()) },
      body: { completed: true, position: "a5" },
    }),
    { subtask: { completed: true, position: "a5" } },
  ],
  [
    "DELETE /subtasks/{subtaskId} 200",
    "for the owner",
    async () => ({ params: { subtaskId: await seedSubtask(d1, await newTask()) } }),
    { ok: true },
  ],
  [
    "GET /tasks/{taskId}/comments 200",
    "with a next page",
    () => ({ as: "viewer", query: "limit=1" }),
    { comments: [{ authorName: "Owner" }], nextCursor: expect.any(String) as unknown },
  ],
  [
    "GET /tasks/{taskId}/comments 400",
    "for an empty page",
    () => ({ query: "limit=0" }),
    invalid("limit"),
  ],
  [
    "POST /tasks/{taskId}/comments 201",
    "for the owner",
    async () => ({ params: { taskId: await newTask() }, body: { body: "Windy today" } }),
    { comment: { body: "Windy today", authorName: "Owner" } },
  ],
  [
    "PATCH /comments/{commentId} 200",
    "for its author, though a viewer",
    async () => ({
      as: "viewer",
      params: { commentId: await seedComment(d1, await newTask(), VIEWER.id) },
      body: { body: "Calm today" },
    }),
    { comment: { body: "Calm today", authorName: "Viewer" } },
  ],
  [
    "DELETE /comments/{commentId} 200",
    "for a project admin",
    async () => ({ params: { commentId: await seedComment(d1, await newTask(), VIEWER.id) } }),
    { ok: true },
  ],
  [
    "GET /tasks/{taskId}/attachments 200",
    "for a viewer",
    () => ({ as: "viewer" }),
    { attachments: [{ filename: "notes.txt", mimeType: "text/plain", uploaderName: "Owner" }] },
  ],
  [
    "POST /tasks/{taskId}/attachments 201",
    "for a PNG",
    async () => ({ params: { taskId: await newTask() }, body: formWith(fakeCoverPngFile()) }),
    { attachment: { filename: "cover.png", mimeType: "image/png" } },
  ],
  [
    "POST /tasks/{taskId}/attachments 500",
    "when storage refuses the file",
    () => ({ as: "withFullStorage", body: formWith(fakeCoverPngFile()) }),
    NOT_SAVED,
  ],
  [
    "DELETE /tasks/{taskId}/attachments/{attachmentId} 200",
    "for the uploader",
    async () => {
      const taskId = await newTask();
      return { params: { taskId, attachmentId: await attach(taskId) } };
    },
    { ok: true },
  ],
  [
    "DELETE /tasks/{taskId}/attachments/{attachmentId} 503",
    "without storage",
    () => ({ as: "withoutServices" }),
    NO_STORAGE,
  ],
  [
    "POST /tasks/{taskId}/labels 201",
    "for a new label",
    async () => ({ params: { taskId: await newTask() }, body: { labelId: here.labelId } }),
    { ok: true },
  ],
  [
    "DELETE /tasks/{taskId}/labels/{labelId} 200",
    "for a label it has",
    async () => {
      const taskId = await newTask();
      await label(taskId);
      return { params: { taskId } };
    },
    { ok: true },
  ],
];

describe("task replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: taskRoutes,
    send,
    here: () => here,
    cases,
    limits: {
      as: "hurried",
      shared: [
        [["POST /projects/{projectId}/tasks/import 429"], 10],
        [["PUT /tasks/{taskId}/cover 429"], 10],
        [["PUT /tasks/{taskId}/cover/unsplash 429"], 10],
        [["POST /tasks/{taskId}/attachments 429"], 20],
      ],
    },
  });
});
