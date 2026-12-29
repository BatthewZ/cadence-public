import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "../../../../db";
import { createDb } from "../../../../db";
import { label, taskLabel } from "../../../../db/schema/label";
import { project, projectMember } from "../../../../db/schema/project";
import { comment, subtask, task, taskGroup } from "../../../../db/schema/task";
import { createTestD1 } from "../../../test-utils/db-setup";
import { TEST_USER, TEST_USER_2 } from "../../../test-utils/fakes";
import {
  seedProject,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../../test-utils/seed";
import { executeImport, previewImport } from "./executor";
import {
  ISO,
  makeComment,
  makeDoc,
  makeGroup,
  makeLabel,
  makeProject,
  makeSubtask,
  makeTask,
  makeUser,
} from "./test-fixtures";

function mustFind<T>(items: T[], predicate: (item: T) => boolean, what: string): T {
  const found = items.find(predicate);
  if (found === undefined) {
    throw new Error(`expected to find ${what}`);
  }
  return found;
}

describe("import executor (Miniflare D1)", () => {
  let d1: D1Database;
  let db: Database;
  let dispose: () => Promise<void>;
  let workspaceId: string;

  beforeEach(async () => {
    ({ d1, dispose } = await createTestD1());
    db = createDb(d1);
    await seedUser(d1, TEST_USER);
    workspaceId = await seedWorkspace(d1, TEST_USER.id);
  });

  afterEach(async () => {
    await dispose();
  });

  it("imports a full graph: every id reminted, every FK resolving to a created row", async () => {
    const rule = { frequency: "weekly" as const, interval: 1, daysOfWeek: [1] };
    const docProject = makeProject({
      name: "Full Graph",
      description: "round-trip",
      budget: 500_000,
      taskGroups: [
        makeGroup({ id: "g1", name: "Backlog" }),
        makeGroup({ id: "g2", name: "Done", isCompletionGroup: true, color: "#22c55e" }),
      ],
      labels: [
        makeLabel({ id: "l1", name: "bug", color: "#ef4444" }),
        makeLabel({ id: "l2", name: "ui", color: "#3b82f6" }),
      ],
      tasks: [
        makeTask("g1", {
          id: "t-parent",
          title: "Recurring parent",
          recurrenceRule: rule,
          recurrenceSeriesId: "series-1",
          dueDate: "2026-02-01T00:00:00.000Z",
          labelIds: ["l1"],
        }),
        makeTask("g1", {
          id: "t-child",
          title: "Recurring child",
          recurrenceRule: rule,
          recurrenceParentId: "t-parent",
          recurrenceSeriesId: "series-1",
          dueDate: "2026-02-08T00:00:00.000Z",
        }),
        makeTask("g2", {
          id: "t-done",
          title: "Done task",
          completed: true,
          completedAt: ISO,
          cost: 1250,
          sourceUid: "ics-uid-1",
          labelIds: ["l1", "l2"],
          subtasks: [makeSubtask({ title: "s1" }), makeSubtask({ title: "s2", completed: true })],
          comments: [makeComment({ body: "ship it" })],
        }),
      ],
    });
    const doc = makeDoc([docProject]);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    expect(report.failedProjects).toEqual([]);
    expect(report.counts).toEqual({
      projects: 1,
      taskGroups: 2,
      tasks: 3,
      labels: 2,
      subtasks: 2,
      comments: 1,
    });

    const projects = await db.select().from(project).where(eq(project.workspaceId, workspaceId));
    expect(projects).toHaveLength(1);
    const created = projects[0];
    expect(created.id).not.toBe(docProject.id);
    expect(created.name).toBe("Full Graph");
    expect(created.budget).toBe(500_000);
    expect(created.position).not.toBeNull();
    expect(created.createdAt.getTime()).toBe(new Date(ISO).getTime());

    const groups = await db.select().from(taskGroup).where(eq(taskGroup.projectId, created.id));
    expect(groups).toHaveLength(2);
    const groupIds = new Set(groups.map((g) => g.id));
    expect(groupIds.has("g1")).toBe(false);

    const tasks = await db.select().from(task).where(eq(task.projectId, created.id));
    expect(tasks).toHaveLength(3);
    for (const t of tasks) {
      expect(groupIds.has(t.taskGroupId)).toBe(true);
    }

    const newParent = mustFind(tasks, (t) => t.title === "Recurring parent", "parent task");
    const newChild = mustFind(tasks, (t) => t.title === "Recurring child", "child task");
    expect(newChild.recurrenceParentId).toBe(newParent.id);
    expect(newParent.recurrenceSeriesId).not.toBeNull();
    expect(newParent.recurrenceSeriesId).toBe(newChild.recurrenceSeriesId);
    expect(newParent.recurrenceSeriesId).not.toBe("series-1");
    expect(newParent.recurrenceRule).toBe(JSON.stringify(rule));

    const doneTask = mustFind(tasks, (t) => t.title === "Done task", "done task");
    expect(doneTask.completed).toBe(true);
    expect(doneTask.cost).toBe(1250);
    expect(doneTask.sourceUid).toBe("ics-uid-1");

    const labels = await db.select().from(label).where(eq(label.projectId, created.id));
    expect(labels).toHaveLength(2);
    const labelIds = new Set(labels.map((l) => l.id));
    const taskIds = new Set(tasks.map((t) => t.id));
    const links = (await db.select().from(taskLabel)).filter((l) => taskIds.has(l.taskId));
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(labelIds.has(link.labelId)).toBe(true);
    }

    const subtasks = (await db.select().from(subtask)).filter((s) => taskIds.has(s.taskId));
    expect(subtasks).toHaveLength(2);
    const comments = (await db.select().from(comment)).filter((c) => taskIds.has(c.taskId));
    expect(comments).toHaveLength(1);
    expect(comments[0].body).toBe("ship it");
  });

  it("assigns email-matched workspace members (case-insensitively) and nulls + reports unmatched users", async () => {
    await seedUser(d1, TEST_USER_2);
    await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

    const doc = makeDoc(
      [
        makeProject({
          taskGroups: [makeGroup({ id: "g1" })],
          tasks: [
            makeTask("g1", { title: "Assigned", assigneeRef: "u-member" }),
            makeTask("g1", {
              title: "Orphan assignee",
              assigneeRef: "u-stranger",
              comments: [makeComment({ body: "by stranger", authorRef: "u-stranger" })],
            }),
            makeTask("g1", {
              title: "Orphan completer",
              completed: true,
              completedAt: ISO,
              completedByRef: "u-stranger",
            }),
          ],
        }),
      ],
      [
        makeUser("u-member", TEST_USER_2.email.toUpperCase()),
        makeUser("u-stranger", "stranger@example.com", "Stray Stranger"),
      ]
    );

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    const tasks = await db.select().from(task);
    expect(mustFind(tasks, (t) => t.title === "Assigned", "assigned task").assigneeId).toBe(
      TEST_USER_2.id
    );
    const orphanAssignee = mustFind(tasks, (t) => t.title === "Orphan assignee", "orphan task");
    expect(orphanAssignee.assigneeId).toBeNull();
    const orphanCompleter = mustFind(
      tasks,
      (t) => t.title === "Orphan completer",
      "orphan completer"
    );
    expect(orphanCompleter.completedBy).toBeNull();
    expect(orphanCompleter.completed).toBe(true);

    const comments = await db.select().from(comment);
    expect(comments).toHaveLength(1);
    expect(comments[0].authorId).toBeNull();

    expect(report.unmatchedUsers).toEqual([
      { email: "stranger@example.com", name: "Stray Stranger", taskCount: 2 },
    ]);
  });

  it("NEVER matches a platform user who is not a workspace member (account-existence guard)", async () => {
    await seedUser(d1, TEST_USER_2);

    const doc = makeDoc(
      [
        makeProject({
          taskGroups: [makeGroup({ id: "g1" })],
          tasks: [makeTask("g1", { title: "Probe", assigneeRef: "u1" })],
        }),
      ],
      [makeUser("u1", TEST_USER_2.email, TEST_USER_2.name)]
    );

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].assigneeId).toBeNull();
    expect(report.unmatchedUsers).toEqual([
      { email: TEST_USER_2.email, name: TEST_USER_2.name, taskCount: 1 },
    ]);
  });

  it("appends imported projects after the workspace's existing projects, in file order", async () => {
    const existingId = await seedProject(d1, workspaceId, { name: "Existing" });
    await d1.prepare("UPDATE project SET position = ? WHERE id = ?").bind("a5", existingId).run();

    const doc = makeDoc([makeProject({ name: "Imp A" }), makeProject({ name: "Imp B" })]);
    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);
    expect(report.counts.projects).toBe(2);

    const rows = await db.select().from(project).where(eq(project.workspaceId, workspaceId));
    expect(rows).toHaveLength(3);
    const posA = mustFind(rows, (r) => r.name === "Imp A", "Imp A").position;
    const posB = mustFind(rows, (r) => r.name === "Imp B", "Imp B").position;
    if (posA === null || posB === null) {
      throw new Error("imported projects must receive fractional-index positions");
    }
    expect(posA > "a5").toBe(true);
    expect(posB > posA).toBe(true);
  });

  it("forces the importing user as project admin and maps only member-matched file members", async () => {
    await seedUser(d1, TEST_USER_2);
    await seedWorkspaceMember(d1, workspaceId, TEST_USER_2.id, "member");

    const doc = makeDoc(
      [
        makeProject({
          members: [
            { userRef: "me", role: "viewer" },
            { userRef: "them", role: "member" },
            { userRef: "ghost", role: "admin" },
          ],
        }),
      ],
      [
        makeUser("me", TEST_USER.email),
        makeUser("them", TEST_USER_2.email),
        makeUser("ghost", "ghost@example.com"),
      ]
    );

    await executeImport(db, workspaceId, TEST_USER.id, doc);

    const members = await db.select().from(projectMember);
    expect(members).toHaveLength(2);
    expect(mustFind(members, (m) => m.userId === TEST_USER.id, "importer membership").role).toBe(
      "admin"
    );
    expect(mustFind(members, (m) => m.userId === TEST_USER_2.id, "member membership").role).toBe(
      "member"
    );
  });

  it("lands every row of a project at full size", async () => {
    const tasks = Array.from({ length: 500 }, (_, i) =>
      makeTask("g1", {
        title: `Task ${i}`,
        labelIds: ["l0", `l${1 + (i % 49)}`],
        subtasks: i === 0 ? Array.from({ length: 100 }, () => makeSubtask()) : [],
        comments: [makeComment()],
      })
    );
    const doc = makeDoc([
      makeProject({
        taskGroups: [makeGroup({ id: "g1" })],
        labels: Array.from({ length: 50 }, (_, i) => makeLabel({ id: `l${i}`, name: `L${i}` })),
        tasks,
      }),
    ]);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    expect(report.failedProjects).toEqual([]);
    const stored = await db.select().from(task).orderBy(task.position);
    expect(stored.map((t) => t.title)).toEqual(tasks.map((t) => t.title));
    expect(await db.$count(label)).toBe(50);
    expect(await db.$count(taskLabel)).toBe(1000);
    expect(await db.$count(subtask)).toBe(100);
    expect(await db.$count(comment)).toBe(500);
  });

  it.each([
    ["next to it", 1],
    ["far after it", 11],
  ])("links a recurring task to a parent listed %s in the file", async (_where, distance) => {
    const tasks = Array.from({ length: 24 }, (_, i) =>
      makeTask("g1", {
        id: `t${i}`,
        title: `Task ${i}`,
        recurrenceParentId: i + distance < 24 ? `t${i + distance}` : null,
      })
    );
    const doc = makeDoc([makeProject({ taskGroups: [makeGroup({ id: "g1" })], tasks })]);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    expect(report.failedProjects).toEqual([]);
    const stored = await db.select().from(task).orderBy(task.position);
    expect(stored.map((t) => t.title)).toEqual(tasks.map((t) => t.title));
    const titleById = new Map(stored.map((t) => [t.id, t.title]));
    expect(stored.map((t) => t.recurrenceParentId && titleById.get(t.recurrenceParentId))).toEqual(
      tasks.map((_, i) => (i + distance < 24 ? `Task ${i + distance}` : null))
    );
  });

  it("removes rows already committed when a project too big for one batch fails", async () => {
    const doc = makeDoc([
      makeProject({
        taskGroups: [makeGroup({ id: "g1" })],
        tasks: [
          ...Array.from({ length: 2100 }, () => makeTask("g1")),
          makeTask("g1", { position: "z1" }),
          makeTask("g1", { position: "z1" }),
        ],
      }),
    ]);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    expect(report.failedProjects).toHaveLength(1);
    expect(report.failedProjects[0].error).toContain("UNIQUE constraint failed");
    expect(await db.$count(task)).toBe(0);
    expect(await db.$count(taskGroup)).toBe(0);
    expect(await db.$count(project)).toBe(0);
  }, 30_000);

  it("rolls back a failed project completely (no orphans) and still imports the rest", async () => {
    const bad = makeProject({
      name: "Bad Project",
      taskGroups: [makeGroup({ id: "gb" })],
      labels: [makeLabel({ id: "lb", name: "doomed" })],
      tasks: [
        makeTask("gb", {
          title: "Dup 1",
          position: "a1",
          subtasks: [makeSubtask()],
          comments: [makeComment()],
        }),
        makeTask("gb", { title: "Dup 2", position: "a1" }),
      ],
    });
    const good = makeProject({
      name: "Good Project",
      taskGroups: [makeGroup({ id: "gg" })],
      tasks: [makeTask("gg", { title: "Survivor" })],
    });
    const doc = makeDoc([bad, good]);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);

    expect(report.failedProjects).toHaveLength(1);
    expect(report.failedProjects[0].name).toBe("Bad Project");
    expect(report.failedProjects[0].error.length).toBeGreaterThan(0);
    expect(report.counts).toEqual({
      projects: 1,
      taskGroups: 1,
      tasks: 1,
      labels: 0,
      subtasks: 0,
      comments: 0,
    });

    const projects = await db.select().from(project).where(eq(project.workspaceId, workspaceId));
    expect(projects).toHaveLength(1);
    expect(projects[0].name).toBe("Good Project");

    expect(await db.select().from(taskGroup)).toHaveLength(1);
    expect(await db.select().from(label)).toHaveLength(0);

    const members = await db.select().from(projectMember);
    expect(members).toHaveLength(1);
    expect(members[0].projectId).toBe(projects[0].id);

    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe("Survivor");
    expect(await db.select().from(subtask)).toHaveLength(0);
    expect(await db.select().from(comment)).toHaveLength(0);
  });

  it("nulls dangling recurrence parents and drops dangling/duplicate label links, with matching preview warnings", async () => {
    const doc = makeDoc([
      makeProject({
        name: "Repairs",
        taskGroups: [makeGroup({ id: "g1" })],
        labels: [makeLabel({ id: "l1", name: "real" })],
        tasks: [
          makeTask("g1", {
            title: "Orphan recurrence",
            recurrenceParentId: "not-in-file",
            labelIds: ["ghost-label", "l1", "l1"],
          }),
        ],
      }),
    ]);

    const preview = await previewImport(db, workspaceId, doc);
    expect(
      preview.warnings.some((w) => w.includes("Orphan recurrence") && w.includes("recurrence"))
    ).toBe(true);
    expect(preview.warnings.some((w) => w.includes("label"))).toBe(true);

    const report = await executeImport(db, workspaceId, TEST_USER.id, doc);
    expect(report.failedProjects).toEqual([]);
    expect(report.warnings).toEqual(preview.warnings);

    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].recurrenceParentId).toBeNull();

    const links = await db.select().from(taskLabel);
    expect(links).toHaveLength(1);
    const labels = await db.select().from(label);
    expect(labels).toHaveLength(1);
    expect(links[0].labelId).toBe(labels[0].id);
  });

  it("previewImport reports counts and unmatched users with ZERO writes", async () => {
    const doc = makeDoc(
      [
        makeProject({
          taskGroups: [makeGroup({ id: "g1" }), makeGroup({ id: "g2" })],
          labels: [makeLabel({ id: "l1" })],
          tasks: [
            makeTask("g1", {
              assigneeRef: "u1",
              subtasks: [makeSubtask()],
              comments: [makeComment(), makeComment({ body: "two" })],
            }),
            makeTask("g2", {}),
          ],
        }),
        makeProject({ taskGroups: [makeGroup({ id: "g3" })], tasks: [makeTask("g3", {})] }),
      ],
      [makeUser("u1", "nobody@example.com")]
    );

    const preview = await previewImport(db, workspaceId, doc);

    expect(preview.counts).toEqual({
      projects: 2,
      taskGroups: 3,
      tasks: 3,
      labels: 1,
      subtasks: 1,
      comments: 2,
    });
    expect(preview.unmatchedUsers).toEqual([
      { email: "nobody@example.com", name: "User u1", taskCount: 1 },
    ]);

    expect(await db.select().from(project)).toHaveLength(0);
    expect(await db.select().from(task)).toHaveLength(0);
    expect(await db.select().from(taskGroup)).toHaveLength(0);
    expect(await db.select().from(label)).toHaveLength(0);
    expect(await db.select().from(projectMember)).toHaveLength(0);
  });

  it("handles an empty document (no projects) without writing or failing", async () => {
    const report = await executeImport(db, workspaceId, TEST_USER.id, makeDoc([]));
    expect(report.counts).toEqual({
      projects: 0,
      taskGroups: 0,
      tasks: 0,
      labels: 0,
      subtasks: 0,
      comments: 0,
    });
    expect(report.failedProjects).toEqual([]);
    expect(report.unmatchedUsers).toEqual([]);
    expect(await db.select().from(project)).toHaveLength(0);
  });
});
