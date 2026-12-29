/// <reference types="@cloudflare/workers-types" />
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb } from "../../../db";
import { type ApiToken, apiToken } from "../../../db/schema/api-token";
import { taskLabel } from "../../../db/schema/label";
import { notification } from "../../../db/schema/notification";
import { subtask, task, taskActivity } from "../../../db/schema/task";
import { startOfUtcDay } from "../../../shared/lib/calendar-day";
import { WEBHOOK_EVENT_TYPES, type WebhookPayloadEnvelope } from "../../../shared/types/webhook";
import type { AppEnv } from "../../env";
import {
  createTestD1,
  fakeAuth,
  fakePat,
  jsonRequest,
  makeTestUser,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  sendAndSettle,
  TEST_USER,
} from "../../test-utils";
import taskRoutes from "./tasks.routes";

const ASSIGNEE = makeTestUser("transition-assignee", "Assignee");
const FORMER_MEMBER = makeTestUser("transition-former-member", "Former Member");
const WEEKLY = { frequency: "weekly", interval: 1 };
const DUE = new Date("2099-01-05T00:00:00.000Z");
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

interface Board {
  workspaceId: string;
  workspaceSlug: string;
  projectId: string;
  todo: string;
  doing: string;
  done: string;
}

interface TransitionBody {
  task: Record<string, unknown> & {
    completed: boolean;
    taskGroupId: string;
    position: string;
    recurrenceRule: unknown;
  };
  nextRecurringTask?:
    | (Record<string, unknown> & { id: string; recurrenceRule: unknown; subtaskCount: number })
    | null;
  removedRecurringTaskId?: string | null;
}

let d1: D1Database;
let dispose: () => Promise<void>;
let board: Board;
const fetchMock = vi.fn<typeof fetch>();

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const person of [TEST_USER, ASSIGNEE, FORMER_MEMBER]) await seedUser(d1, person);
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response("OK", { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  board = await seedBoard();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function seedBoard(): Promise<Board> {
  const workspaceSlug = crypto.randomUUID();
  const workspaceId = await seedWorkspace(d1, TEST_USER.id, { slug: workspaceSlug });
  await seedWorkspaceMember(d1, workspaceId, ASSIGNEE.id, "member");
  const projectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, ASSIGNEE.id, "member");
  await seedWebhook(d1, workspaceId, { events: JSON.stringify(WEBHOOK_EVENT_TYPES) });
  return {
    workspaceId,
    workspaceSlug,
    projectId,
    todo: await seedTaskGroup(d1, projectId, { name: "To Do", position: "a0" }),
    doing: await seedTaskGroup(d1, projectId, { name: "Doing", position: "a1" }),
    done: await seedTaskGroup(d1, projectId, {
      name: "Done",
      isCompletionGroup: true,
      position: "a2",
    }),
  };
}

async function makeRecurring(taskId: string, rule: object = WEEKLY) {
  await d1
    .prepare("UPDATE task SET recurrence_rule = ?, recurrence_series_id = ? WHERE id = ?")
    .bind(JSON.stringify(rule), crypto.randomUUID(), taskId)
    .run();
}

async function seedRecurringTask(on: Board = board, groupId = on.todo) {
  const taskId = await seedTask(d1, on.projectId, groupId, {
    title: "Water the plants",
    assigneeId: ASSIGNEE.id,
    dueDate: DUE,
  });
  await makeRecurring(taskId);
  return taskId;
}

function app(database: D1Database, token?: ApiToken) {
  return new Hono<AppEnv>()
    .use("*", fakeAuth(database, TEST_USER, token && { apiToken: token }))
    .route("/", taskRoutes)
    .onError((error, c) => c.json({ error: error.message }, 500));
}

async function send(request: Request, database: D1Database = d1, token?: ApiToken) {
  const res = await sendAndSettle(app(database, token), request);
  return { status: res.status, body: await res.json<TransitionBody>() };
}

const tick = (taskId: string, database?: D1Database, token?: ApiToken) =>
  send(jsonRequest("POST", `/tasks/${taskId}/complete`), database, token);

const untick = (taskId: string, database?: D1Database) =>
  send(jsonRequest("POST", `/tasks/${taskId}/uncomplete`), database);

const drag = (taskId: string, taskGroupId: string, position = "a5", database?: D1Database) =>
  send(jsonRequest("PATCH", `/tasks/${taskId}/move`, { taskGroupId, position }), database);

const db = () => createDb(d1);

const storedTask = async (taskId: string) =>
  (await db().select().from(task).where(eq(task.id, taskId)))[0];

const nextOf = (taskId: string) =>
  db().select().from(task).where(eq(task.recurrenceParentId, taskId));

const actionsOn = async (taskId: string) =>
  (await db().select().from(taskActivity).where(eq(taskActivity.taskId, taskId)))
    .map((row) => row.action)
    .sort();

function sentWebhooks(on: Board = board) {
  return fetchMock.mock.calls
    .map(([, init]) => JSON.parse(init?.body as string) as WebhookPayloadEnvelope)
    .filter((payload) => payload.workspace.id === on.workspaceId);
}

const sentEvents = () =>
  sentWebhooks()
    .map((payload) => payload.event)
    .sort();

async function forgetSideEffects() {
  fetchMock.mockClear();
  await d1.batch([d1.prepare("DELETE FROM task_activity"), d1.prepare("DELETE FROM notification")]);
}

function comparable(value: unknown, on: Board, names: Record<string, string>): unknown {
  const known: Record<string, string> = {
    [on.workspaceId]: "workspace",
    [on.workspaceSlug]: "slug",
    [on.projectId]: "project",
    [on.todo]: "todo",
    [on.doing]: "doing",
    [on.done]: "done",
    ...names,
  };
  const varying = new Set(["position", "createdAt", "updatedAt", "timestamp"]);
  const json = JSON.stringify(value, (key, field: unknown) => {
    if (varying.has(key)) return undefined;
    return key === "completedAt" ? field !== null : field;
  });
  return JSON.parse(json.replace(UUID, (id) => known[id] ?? "other"));
}

const sorted = <T>(rows: T[], by: (row: T) => string) =>
  [...rows].sort((a, b) => by(a).localeCompare(by(b)));

async function everythingObservable(on: Board, taskId: string, body: TransitionBody) {
  const [next] = await nextOf(taskId);
  const names: Record<string, string> = { [taskId]: "task" };
  if (next) names[next.id] = "next";
  if (body.removedRecurringTaskId) names[body.removedRecurringTaskId] = "removed";

  const tasks = await db().select().from(task).where(eq(task.projectId, on.projectId));
  const activity = await db()
    .select()
    .from(taskActivity)
    .innerJoin(task, eq(task.id, taskActivity.taskId))
    .where(eq(task.projectId, on.projectId));
  const notifications = await db()
    .select()
    .from(notification)
    .where(eq(notification.projectId, on.projectId));
  const nextSubtasks = next
    ? await db().select().from(subtask).where(eq(subtask.taskId, next.id)).orderBy(subtask.position)
    : [];
  const nextLabels = next
    ? await db().select().from(taskLabel).where(eq(taskLabel.taskId, next.id))
    : [];

  return comparable(
    {
      task: tasks.find((row) => row.id === taskId),
      next: next ?? null,
      taskCount: tasks.length,
      nextSubtasks: nextSubtasks.map(({ title, completed }) => ({ title, completed })),
      nextLabelCount: nextLabels.length,
      activity: sorted(
        activity.map((row) => ({ ...row.task_activity, id: "activity" })),
        (row) => row.action + row.newValue
      ),
      notifications: sorted(
        notifications.map((row) => ({ ...row, id: "notification" })),
        (row) => row.type
      ),
      webhooks: sorted(
        sentWebhooks(on).map((payload) => ({ ...payload, id: "delivery" })),
        (payload) => payload.event
      ),
      response: {
        task: body.task,
        nextRecurringTask: body.nextRecurringTask ?? null,
        removedRecurringTaskId: body.removedRecurringTaskId ?? null,
      },
    },
    on,
    names
  );
}

function beforeTaskWrite(interruption: () => Promise<unknown>) {
  let writing = false;
  let interrupted = false;
  const database = new Proxy(d1, {
    get(target, key) {
      if (key === "prepare") {
        return (query: string) => {
          writing ||= /^update "task"/i.test(query);
          return target.prepare(query);
        };
      }
      if (key === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          if (writing && !interrupted) {
            interrupted = true;
            await interruption();
          }
          return target.batch(statements);
        };
      }
      const member: unknown = Reflect.get(target, key);
      return typeof member === "function" ? (member.bind(target) as unknown) : member;
    },
  });
  return { database, wasInterrupted: () => interrupted };
}

async function whileRefusing(trigger: string, run: () => Promise<void>) {
  await d1.prepare(`CREATE TRIGGER refuse_write ${trigger}`).run();
  try {
    await run();
  } finally {
    await d1.prepare("DROP TRIGGER refuse_write").run();
  }
}

const WAYS_TO_COMPLETE = [
  { way: "ticking", complete: (id: string, database?: D1Database) => tick(id, database) },
  {
    way: "dragging into Done",
    complete: (id: string, database?: D1Database) => drag(id, board.done, "a5", database),
  },
];

const WAYS_TO_REOPEN = [
  { way: "unticking", reopen: untick },
  {
    way: "dragging out of Done",
    reopen: (id: string, database?: D1Database) => drag(id, board.todo, "a5", database),
  },
];

interface PairCase {
  name: string;
  seed: (on: Board) => Promise<string>;
  events: string[];
}

describe("ticking and dragging into Done", () => {
  const CASES: PairCase[] = [
    {
      name: "an unassigned task",
      seed: (on) => seedTask(d1, on.projectId, on.todo),
      events: ["task.completed", "task.moved"],
    },
    {
      name: "a task assigned to a teammate",
      seed: (on) => seedTask(d1, on.projectId, on.doing, { assigneeId: ASSIGNEE.id }),
      events: ["task.completed", "task.moved"],
    },
    {
      name: "a task assigned to the person completing it",
      seed: (on) => seedTask(d1, on.projectId, on.todo, { assigneeId: TEST_USER.id }),
      events: ["task.completed", "task.moved"],
    },
    {
      name: "a recurring task assigned to someone who left the project",
      seed: async (on) => {
        const taskId = await seedTask(d1, on.projectId, on.todo, {
          assigneeId: FORMER_MEMBER.id,
          dueDate: DUE,
        });
        await makeRecurring(taskId);
        return taskId;
      },
      events: ["task.completed", "task.created", "task.moved"],
    },
    {
      name: "a recurring task with subtasks and labels",
      seed: async (on) => {
        const taskId = await seedRecurringTask(on, on.doing);
        await seedSubtask(d1, taskId, { title: "Fill the can", completed: true });
        await seedSubtask(d1, taskId, { title: "Water the fern" });
        const labelId = await seedLabel(d1, on.projectId, "Home");
        await d1
          .prepare("INSERT INTO task_label (id, taskId, labelId, createdAt) VALUES (?, ?, ?, 0)")
          .bind(crypto.randomUUID(), taskId, labelId)
          .run();
        return taskId;
      },
      events: ["task.completed", "task.created", "task.moved"],
    },
    {
      name: "the last occurrence of a series",
      seed: async (on) => {
        const taskId = await seedRecurringTask(on);
        await makeRecurring(taskId, { ...WEEKLY, endDate: "2099-01-06" });
        return taskId;
      },
      events: ["task.completed", "task.moved"],
    },
  ];

  it.each(CASES)("have the same effects on $name", async ({ seed, events }) => {
    const tickBoard = board;
    const dragBoard = await seedBoard();
    const ticked = await seed(tickBoard);
    const dragged = await seed(dragBoard);

    const tickResult = await tick(ticked);
    const dragResult = await drag(dragged, dragBoard.done);

    expect([tickResult.status, dragResult.status]).toEqual([200, 200]);
    expect(await everythingObservable(dragBoard, dragged, dragResult.body)).toEqual(
      await everythingObservable(tickBoard, ticked, tickResult.body)
    );
    expect(sentEvents()).toEqual(events);
  });

  it.each(WAYS_TO_COMPLETE)("$way tells the assignee", async ({ complete }) => {
    const taskId = await seedTask(d1, board.projectId, board.todo, {
      title: "Ship it",
      assigneeId: ASSIGNEE.id,
    });

    await complete(taskId);

    const told = await db().select().from(notification).where(eq(notification.taskId, taskId));
    expect(told.map(({ userId, type, title }) => ({ userId, type, title }))).toEqual([
      { userId: ASSIGNEE.id, type: "task_completed", title: '"Ship it" was marked complete' },
    ]);
  });
});

describe("unticking and dragging out of Done", () => {
  const CASES: (PairCase & { nextWasEdited?: boolean })[] = [
    {
      name: "a task assigned to a teammate",
      seed: (on) => seedTask(d1, on.projectId, on.todo, { assigneeId: ASSIGNEE.id }),
      events: ["task.moved", "task.uncompleted"],
    },
    {
      name: "a recurring task whose next occurrence is untouched",
      seed: seedRecurringTask,
      events: ["task.deleted", "task.moved", "task.uncompleted"],
    },
    {
      name: "a recurring task whose next occurrence was edited",
      seed: seedRecurringTask,
      nextWasEdited: true,
      events: ["task.moved", "task.uncompleted"],
    },
  ];

  it.each(CASES)("have the same effects on $name", async ({ seed, nextWasEdited, events }) => {
    const untickBoard = board;
    const dragBoard = await seedBoard();
    const unticked = await seed(untickBoard);
    const dragged = await seed(dragBoard);
    for (const taskId of [unticked, dragged]) {
      await tick(taskId);
      if (nextWasEdited) {
        await d1
          .prepare("UPDATE task SET updatedAt = updatedAt + 60 WHERE recurrence_parent_id = ?")
          .bind(taskId)
          .run();
      }
    }
    await forgetSideEffects();

    const untickResult = await untick(unticked);
    const dragResult = await drag(dragged, dragBoard.todo);

    expect([untickResult.status, dragResult.status]).toEqual([200, 200]);
    expect(await everythingObservable(dragBoard, dragged, dragResult.body)).toEqual(
      await everythingObservable(untickBoard, unticked, untickResult.body)
    );
    expect(sentEvents()).toEqual(events);
  });
});

describe("what an event says", () => {
  it.each(WAYS_TO_COMPLETE)("$way names the columns a task moved between", async ({ complete }) => {
    const taskId = await seedTask(d1, board.projectId, board.doing);

    await complete(taskId);

    const moved = sentWebhooks().find((payload) => payload.event === "task.moved");
    expect(moved?.changes).toEqual({
      taskGroupId: { from: board.doing, to: board.done },
      taskGroup: {
        from: { id: board.doing, name: "Doing" },
        to: { id: board.done, name: "Done" },
      },
    });
    expect(moved?.data).toMatchObject({
      completed: true,
      completedByUser: { id: TEST_USER.id, name: TEST_USER.name, email: TEST_USER.email },
      taskGroup: { id: board.done, name: "Done" },
    });
  });

  it.each(WAYS_TO_COMPLETE)(
    "$way answers with a recurrence object and sends webhooks the stored string",
    async ({ complete }) => {
      const { body } = await complete(await seedRecurringTask());

      expect(body.task.recurrenceRule).toEqual(WEEKLY);
      expect(body.nextRecurringTask?.recurrenceRule).toEqual(WEEKLY);
      const stored = JSON.stringify(WEEKLY);
      expect(sentWebhooks().map(({ data }) => data.recurrenceRule)).toEqual([
        stored,
        stored,
        stored,
      ]);
    }
  );

  it("credits the token on every activity entry", async () => {
    const token = fakePat({ id: crypto.randomUUID(), workspaceId: board.workspaceId });
    await db()
      .insert(apiToken)
      .values({ ...token, tokenHash: token.id });
    const taskId = await seedRecurringTask();

    await tick(taskId, d1, token);

    const [next] = await nextOf(taskId);
    const entries = await db().select().from(taskActivity);
    const ours = entries.filter((row) => row.taskId === taskId || row.taskId === next.id);
    expect(ours.map((row) => [row.action, row.apiTokenId]).sort()).toEqual([
      ["completed", token.id],
      ["created", token.id],
      ["moved", token.id],
    ]);
  });
});

describe("completing where there is no Done column", () => {
  it("completes in place, without a move", async () => {
    await d1
      .prepare("UPDATE task_group SET is_completion_group = 0 WHERE id = ?")
      .bind(board.done)
      .run();
    const taskId = await seedTask(d1, board.projectId, board.doing, { position: "a7" });

    const { body } = await tick(taskId);

    expect(body.task).toMatchObject({ completed: true, taskGroupId: board.doing, position: "a7" });
    expect(await actionsOn(taskId)).toEqual(["completed"]);
    expect(sentEvents()).toEqual(["task.completed"]);
  });

  it("reopens in place, without a move", async () => {
    const taskId = await seedTask(d1, board.projectId, board.doing, {
      completed: true,
      position: "a7",
    });

    const { body } = await untick(taskId);

    expect(body.task).toMatchObject({ completed: false, taskGroupId: board.doing, position: "a7" });
    expect(await actionsOn(taskId)).toEqual(["reopened"]);
    expect(sentEvents()).toEqual(["task.uncompleted"]);
  });
});

describe("repeating a tick", () => {
  it("leaves a completed task where it is, even outside Done", async () => {
    const taskId = await seedTask(d1, board.projectId, board.doing, { completed: true });
    const before = await storedTask(taskId);

    const { status } = await tick(taskId);

    expect(status).toBe(200);
    expect(await storedTask(taskId)).toEqual(before);
    expect(sentEvents()).toEqual([]);
  });
});

describe("moving without changing completion", () => {
  it.each([
    { state: "ticked", completed: true, column: "doing" as const },
    { state: "open", completed: false, column: "done" as const },
  ])(
    "reordering a $state recurring task inside $column only changes its position",
    async ({ completed, column }) => {
      const taskId = await seedRecurringTask(board, board[column]);
      await d1
        .prepare("UPDATE task SET completed = ? WHERE id = ?")
        .bind(completed ? 1 : 0, taskId)
        .run();

      const { status, body } = await drag(taskId, board[column], "a9");

      expect(status).toBe(200);
      expect(body.task).toMatchObject({ completed, position: "a9" });
      expect((await storedTask(taskId)).position).toBe("a9");
      expect(await nextOf(taskId)).toEqual([]);
      expect(await actionsOn(taskId)).toEqual([]);
      expect(sentEvents()).toEqual([]);
    }
  );

  it("moving between open columns sends only task.moved", async () => {
    const taskId = await seedTask(d1, board.projectId, board.todo);

    await drag(taskId, board.doing);

    expect(await actionsOn(taskId)).toEqual(["moved"]);
    expect(sentEvents()).toEqual(["task.moved"]);
  });

  it("moving between Done columns keeps who completed it and when", async () => {
    const archive = await seedTaskGroup(d1, board.projectId, {
      name: "Archive",
      isCompletionGroup: true,
    });
    const taskId = await seedTask(d1, board.projectId, board.done, { completed: true });
    await d1
      .prepare("UPDATE task SET completedAt = 1000, completedBy = ? WHERE id = ?")
      .bind(ASSIGNEE.id, taskId)
      .run();

    await drag(taskId, archive);

    expect(await storedTask(taskId)).toMatchObject({
      taskGroupId: archive,
      completed: true,
      completedAt: new Date(1_000_000),
      completedBy: ASSIGNEE.id,
    });
    expect(sentEvents()).toEqual(["task.moved"]);
  });
});

describe.each(WAYS_TO_COMPLETE)("completing a recurring task by $way", ({ complete }) => {
  it("copies 100 subtasks and 50 labels to the next one", async () => {
    const taskId = await seedRecurringTask();
    const steps = Array.from({ length: 100 }, (_, i) => `Step ${i}`);
    await d1.batch([
      ...steps.map((title, i) =>
        d1
          .prepare(
            "INSERT INTO subtask (id, taskId, title, completed, position, createdAt) VALUES (?, ?, ?, 1, ?, 0)"
          )
          .bind(crypto.randomUUID(), taskId, title, `a${String(i).padStart(3, "0")}`)
      ),
      ...Array.from({ length: 50 }, (_, i) => {
        const labelId = crypto.randomUUID();
        return [
          d1
            .prepare(
              "INSERT INTO label (id, projectId, name, color, createdAt) VALUES (?, ?, ?, '#ef4444', 0)"
            )
            .bind(labelId, board.projectId, `Label ${i}`),
          d1
            .prepare("INSERT INTO task_label (id, taskId, labelId, createdAt) VALUES (?, ?, ?, 0)")
            .bind(crypto.randomUUID(), taskId, labelId),
        ];
      }).flat(),
    ]);

    const { status, body } = await complete(taskId);

    expect(status).toBe(200);
    expect(body.nextRecurringTask).toMatchObject({
      subtaskCount: 100,
      subtaskCompletedCount: 0,
      commentCount: 0,
    });
    expect(body.nextRecurringTask?.labels).toHaveLength(50);
    const [next, ...others] = await nextOf(taskId);
    expect(others).toEqual([]);
    const copied = await db()
      .select()
      .from(subtask)
      .where(eq(subtask.taskId, next.id))
      .orderBy(subtask.position);
    expect(copied.map((row) => row.title)).toEqual(steps);
    expect(copied.some((row) => row.completed)).toBe(false);
    expect(await db().select().from(taskLabel).where(eq(taskLabel.taskId, next.id))).toHaveLength(
      50
    );
  });

  it("puts the next one at the end of the column the task came from", async () => {
    const taskId = await seedRecurringTask(board, board.doing);
    const last = await seedTask(d1, board.projectId, board.doing);

    await complete(taskId);

    const [next] = await nextOf(taskId);
    expect(next.taskGroupId).toBe(board.doing);
    expect(next.position > (await storedTask(last)).position).toBe(true);
  });

  it.each([
    { due: "no due date", dueDate: null },
    { due: "a due date already past", dueDate: new Date("2020-01-05T00:00:00.000Z") },
  ])("dates the next one a week from today when the task has $due", async ({ dueDate }) => {
    const taskId = await seedTask(d1, board.projectId, board.todo, {
      dueDate: dueDate ?? undefined,
    });
    await makeRecurring(taskId);
    const earliest = startOfUtcDay().getTime() + WEEK_MS;

    await complete(taskId);

    const [next] = await nextOf(taskId);
    const latest = startOfUtcDay().getTime() + WEEK_MS;
    expect([earliest, latest]).toContain(next.dueDate?.getTime());
  });

  it("keeps a next one that was edited, without announcing it again", async () => {
    const taskId = await seedRecurringTask();
    await tick(taskId);
    await d1
      .prepare("UPDATE task SET updatedAt = updatedAt + 60 WHERE recurrence_parent_id = ?")
      .bind(taskId)
      .run();
    const [edited] = await nextOf(taskId);
    await untick(taskId);
    await forgetSideEffects();

    const { status, body } = await complete(taskId);

    expect(status).toBe(200);
    expect(body.nextRecurringTask).toBeNull();
    expect(await nextOf(taskId)).toEqual([edited]);
    expect(sentEvents()).toEqual(["task.completed", "task.moved"]);
  });

  it("neither assigns nor tells someone who left the project", async () => {
    const taskId = await seedTask(d1, board.projectId, board.todo, {
      assigneeId: FORMER_MEMBER.id,
      dueDate: DUE,
    });
    await makeRecurring(taskId);

    await complete(taskId);

    expect(await nextOf(taskId)).toMatchObject([{ assigneeId: null }]);
    expect(
      await db().select().from(notification).where(eq(notification.userId, FORMER_MEMBER.id))
    ).toEqual([]);
  });

  it("changes nothing when the next one can't be written, and works when tried again", async () => {
    const taskId = await seedRecurringTask();
    await seedSubtask(d1, taskId);
    const before = await storedTask(taskId);

    await whileRefusing(
      "BEFORE INSERT ON subtask BEGIN SELECT RAISE(ABORT, 'refused'); END",
      async () => {
        expect((await complete(taskId)).status).toBe(500);
      }
    );

    expect(await storedTask(taskId)).toEqual(before);
    expect(await nextOf(taskId)).toEqual([]);
    expect(await actionsOn(taskId)).toEqual([]);
    expect(sentEvents()).toEqual([]);

    const retried = await complete(taskId);
    expect(retried.status).toBe(200);
    expect(retried.body.nextRecurringTask?.subtaskCount).toBe(1);
    expect(await nextOf(taskId)).toHaveLength(1);
  });

  it("fails rather than ending the series when every position it tries is taken", async () => {
    const taskId = await seedRecurringTask();

    await whileRefusing(
      `BEFORE INSERT ON task WHEN NEW.recurrence_parent_id IS NOT NULL BEGIN
         INSERT INTO task (id, projectId, taskGroupId, title, completed, priority, position, createdAt, updatedAt)
         VALUES ('rival', NEW.projectId, NEW.taskGroupId, 'Rival', 0, 'none', NEW.position, 0, 0);
       END`,
      async () => {
        const { status, body } = await complete(taskId);
        expect(status).toBe(500);
        expect(body).toEqual({ error: "Position conflict persisted after 10 attempts" });
      }
    );

    expect((await storedTask(taskId)).completed).toBe(false);
  });

  it("finds another position when a new task takes the one it chose", async () => {
    const taskId = await seedRecurringTask();
    const { database, wasInterrupted } = beforeTaskWrite(() =>
      send(
        jsonRequest("POST", `/projects/${board.projectId}/tasks`, {
          title: "Rival",
          taskGroupId: board.todo,
        })
      )
    );

    const { status, body } = await complete(taskId, database);

    expect(wasInterrupted()).toBe(true);
    expect(status).toBe(200);
    expect(await nextOf(taskId)).toMatchObject([{ id: body.nextRecurringTask?.id }]);
  });

  it("creates one next task when someone else completes it at the same moment", async () => {
    const taskId = await seedRecurringTask();
    const { database, wasInterrupted } = beforeTaskWrite(() => tick(taskId));

    const { status, body } = await complete(taskId, database);

    expect(wasInterrupted()).toBe(true);
    expect(status).toBe(200);
    expect(body.task.completed).toBe(true);
    expect(body.nextRecurringTask ?? null).toBeNull();
    expect(await nextOf(taskId)).toHaveLength(1);
    expect(await actionsOn(taskId)).toEqual(["completed", "moved"]);
    expect(sentEvents()).toEqual(["task.completed", "task.created", "task.moved"]);
  });

  it("does nothing the second time", async () => {
    const taskId = await seedRecurringTask();
    await complete(taskId);
    const { completed, completedAt, completedBy, taskGroupId, position } = await storedTask(taskId);
    await forgetSideEffects();

    const { status, body } = await complete(taskId);

    expect(status).toBe(200);
    expect(body.nextRecurringTask ?? null).toBeNull();
    expect(await storedTask(taskId)).toMatchObject({
      completed,
      completedAt,
      completedBy,
      taskGroupId,
      position,
    });
    expect(await nextOf(taskId)).toHaveLength(1);
    expect(await actionsOn(taskId)).toEqual([]);
    expect(sentEvents()).toEqual([]);
  });
});

describe("a change that lands between reading a task and writing it", () => {
  it("doesn't create a next task for a completion that no longer applies", async () => {
    const taskId = await seedRecurringTask();
    const { database, wasInterrupted } = beforeTaskWrite(async () => {
      await tick(taskId);
      await d1.prepare("DELETE FROM task WHERE recurrence_parent_id = ?").bind(taskId).run();
    });

    const { status } = await tick(taskId, database);

    expect(wasInterrupted()).toBe(true);
    expect(status).toBe(200);
    expect(await nextOf(taskId)).toEqual([]);
  });

  it("reports the column a task really came from", async () => {
    const taskId = await seedTask(d1, board.projectId, board.todo);
    const { database, wasInterrupted } = beforeTaskWrite(() => drag(taskId, board.doing));

    await tick(taskId, database);

    expect(wasInterrupted()).toBe(true);
    const moves = sentWebhooks().filter((payload) => payload.event === "task.moved");
    expect(moves.map((payload) => payload.changes?.taskGroupId)).toEqual([
      { from: board.todo, to: board.doing },
      { from: board.doing, to: board.done },
    ]);
  });

  it("answers 404 for a task deleted meanwhile", async () => {
    const taskId = await seedRecurringTask();
    const { database, wasInterrupted } = beforeTaskWrite(() =>
      d1.prepare("DELETE FROM task WHERE id = ?").bind(taskId).run()
    );

    expect((await tick(taskId, database)).status).toBe(404);
    expect(wasInterrupted()).toBe(true);
    expect(sentEvents()).toEqual([]);
  });

  it.each(WAYS_TO_REOPEN)(
    "$way reopens once when someone else reopens it at the same moment",
    async ({ reopen }) => {
      const taskId = await seedRecurringTask();
      await tick(taskId);
      await forgetSideEffects();
      const { database, wasInterrupted } = beforeTaskWrite(() => untick(taskId));

      expect((await reopen(taskId, database)).status).toBe(200);

      expect(wasInterrupted()).toBe(true);
      expect((await storedTask(taskId)).completed).toBe(false);
      expect(await actionsOn(taskId)).toEqual(["moved", "reopened"]);
      expect(sentEvents()).toEqual(["task.deleted", "task.moved", "task.uncompleted"]);
    }
  );
});

it.each([
  { action: "ticking", completed: false, act: (id: string) => tick(id) },
  { action: "unticking", completed: true, act: (id: string) => untick(id) },
  {
    action: "moving to another column",
    completed: false,
    act: (id: string) => drag(id, board.doing),
  },
  { action: "reordering", completed: false, act: (id: string) => drag(id, board.todo) },
])("$action marks the task as changed, so other screens refresh", async ({ completed, act }) => {
  const taskId = await seedTask(d1, board.projectId, completed ? board.done : board.todo, {
    completed,
  });
  await d1.prepare("UPDATE task SET updatedAt = 1 WHERE id = ?").bind(taskId).run();

  expect((await act(taskId)).status).toBe(200);

  const row = await d1
    .prepare("SELECT updatedAt FROM task WHERE id = ?")
    .bind(taskId)
    .first<{ updatedAt: number }>();
  expect(row!.updatedAt).toBeGreaterThan(1);
});
