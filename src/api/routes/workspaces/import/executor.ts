import { desc, eq } from "drizzle-orm";

import type { Database } from "../../../../db";
import type { CompleteRow } from "../../../../db/complete-row";
import { user } from "../../../../db/schema/auth";
import { label, taskLabel } from "../../../../db/schema/label";
import { project, projectMember } from "../../../../db/schema/project";
import { comment, subtask, task, taskGroup } from "../../../../db/schema/task";
import { workspaceMember } from "../../../../db/schema/workspace";
import { generateNKeysBetween } from "../../../../shared/lib/fractional-index";
import type { ExportedProject, ExportedTask } from "../../../../shared/schemas/workspace-export";
import type {
  ImportCounts,
  ImportDocument,
  ImportFailedProject,
  ImportUnmatchedUser,
} from "../../../../shared/schemas/workspace-import";
import { insertStatements, runBatches } from "../../../lib/d1-limits";

export interface ImportExecutionReport {
  counts: ImportCounts;
  unmatchedUsers: ImportUnmatchedUser[];
  failedProjects: ImportFailedProject[];
  warnings: string[];
}

export interface ImportPreviewReport {
  counts: ImportCounts;
  unmatchedUsers: ImportUnmatchedUser[];
  warnings: string[];
}

export interface ResolvedUsers {
  refToUserId: Map<string, string>;
  unmatchedUsers: ImportUnmatchedUser[];
}

export async function resolveUserMap(
  db: Database,
  workspaceId: string,
  doc: ImportDocument
): Promise<ResolvedUsers> {
  const members = await db
    .select({ userId: workspaceMember.userId, email: user.email })
    .from(workspaceMember)
    .innerJoin(user, eq(workspaceMember.userId, user.id))
    .where(eq(workspaceMember.workspaceId, workspaceId));

  const memberIdByEmail = new Map<string, string>(
    members.map((m) => [m.email.toLowerCase(), m.userId])
  );

  const refToUserId = new Map<string, string>();
  const unmatchedRefs: { ref: string; email: string; name: string }[] = [];
  for (const entry of doc.users) {
    const userId = memberIdByEmail.get(entry.email.toLowerCase());
    if (userId !== undefined) {
      refToUserId.set(entry.ref, userId);
    } else {
      unmatchedRefs.push(entry);
    }
  }

  const taskCountByRef = new Map<string, number>();
  for (const p of doc.projects) {
    for (const t of p.tasks) {
      const refs = new Set<string>();
      if (t.assigneeRef !== null) refs.add(t.assigneeRef);
      if (t.completedByRef !== null) refs.add(t.completedByRef);
      for (const c of t.comments) {
        if (c.authorRef !== null) refs.add(c.authorRef);
      }
      for (const ref of refs) {
        taskCountByRef.set(ref, (taskCountByRef.get(ref) ?? 0) + 1);
      }
    }
  }

  return {
    refToUserId,
    unmatchedUsers: unmatchedRefs.map((u) => ({
      email: u.email,
      name: u.name,
      taskCount: taskCountByRef.get(u.ref) ?? 0,
    })),
  };
}

export async function previewImport(
  db: Database,
  workspaceId: string,
  doc: ImportDocument
): Promise<ImportPreviewReport> {
  const { unmatchedUsers } = await resolveUserMap(db, workspaceId, doc);
  const counts = zeroCounts();
  const warnings: string[] = [];

  for (const source of doc.projects) {
    const repaired = repairProject(source);
    warnings.push(...repaired.warnings);
    addProjectToCounts(counts, repaired.project);
  }

  return { counts, unmatchedUsers, warnings };
}

export async function executeImport(
  db: Database,
  workspaceId: string,
  importingUserId: string,
  doc: ImportDocument
): Promise<ImportExecutionReport> {
  const { refToUserId, unmatchedUsers } = await resolveUserMap(db, workspaceId, doc);

  const positions = await nextProjectPositions(db, workspaceId, doc.projects.length);

  const counts = zeroCounts();
  const failedProjects: ImportFailedProject[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < doc.projects.length; i++) {
    const source = doc.projects[i];

    let repairWarnings: string[];
    let plan: ProjectRowPlan;
    try {
      const repaired = repairProject(source);
      repairWarnings = repaired.warnings;
      plan = buildProjectRows(repaired.project, {
        workspaceId,
        importingUserId,
        refToUserId,
        position: positions[i],
      });
    } catch (err) {
      failedProjects.push({ name: source.name, error: errorMessage(err) });
      continue;
    }

    try {
      await runBatches(db, [
        ...insertStatements(db, project, [plan.projectRow]),
        ...insertStatements(db, projectMember, plan.memberRows),
        ...insertStatements(db, taskGroup, plan.groupRows),
        ...insertStatements(db, label, plan.labelRows),
        ...insertStatements(db, task, plan.taskRows),
        ...insertStatements(db, subtask, plan.subtaskRows),
        ...insertStatements(db, comment, plan.commentRows),
        ...insertStatements(db, taskLabel, plan.taskLabelRows),
      ]);
    } catch (err) {
      const failure: ImportFailedProject = {
        name: source.name,
        error: errorMessage(err),
      };
      try {
        await db.batch([
          db.delete(task).where(eq(task.projectId, plan.projectId)),
          db.delete(project).where(eq(project.id, plan.projectId)),
        ] as const);
      } catch (rollbackErr) {
        failure.error += ` (rollback may be incomplete: ${errorMessage(rollbackErr)})`;
      }
      failedProjects.push(failure);
      continue;
    }

    addProjectToCounts(counts, source);
    warnings.push(...repairWarnings);
  }

  return { counts, unmatchedUsers, failedProjects, warnings };
}

export interface RepairedProject {
  project: ExportedProject;
  warnings: string[];
}

export function repairProject(source: ExportedProject): RepairedProject {
  const warnings: string[] = [];
  const taskIds = new Set(source.tasks.map((t) => t.id));
  const labelIds = new Set(source.labels.map((l) => l.id));

  let anyChanged = false;
  const tasks = source.tasks.map((t) => {
    let changed = false;

    let recurrenceParentId = t.recurrenceParentId;
    if (recurrenceParentId !== null && !taskIds.has(recurrenceParentId)) {
      warnings.push(
        `Project "${source.name}": task "${t.title}" references a recurrence parent that is not in the file; the recurrence link was removed.`
      );
      recurrenceParentId = null;
      changed = true;
    }

    const keptLabelIds: string[] = [];
    const seenLabelIds = new Set<string>();
    let droppedLabels = 0;
    for (const id of t.labelIds) {
      if (!labelIds.has(id)) {
        droppedLabels += 1;
        continue;
      }
      if (seenLabelIds.has(id)) continue;
      seenLabelIds.add(id);
      keptLabelIds.push(id);
    }
    if (droppedLabels > 0) {
      warnings.push(
        `Project "${source.name}": task "${t.title}" references ${droppedLabels} label${droppedLabels === 1 ? "" : "s"} that ${droppedLabels === 1 ? "is" : "are"} not in the file; the label link${droppedLabels === 1 ? " was" : "s were"} removed.`
      );
    }
    if (keptLabelIds.length !== t.labelIds.length) changed = true;

    if (!changed) return t;
    anyChanged = true;
    return { ...t, recurrenceParentId, labelIds: keptLabelIds };
  });

  return {
    project: anyChanged ? { ...source, tasks } : source,
    warnings,
  };
}

interface ProjectRowPlan {
  projectId: string;
  projectRow: CompleteRow<typeof project>;
  memberRows: CompleteRow<typeof projectMember>[];
  groupRows: CompleteRow<typeof taskGroup>[];
  labelRows: CompleteRow<typeof label>[];
  taskRows: CompleteRow<typeof task>[];
  subtaskRows: CompleteRow<typeof subtask>[];
  commentRows: CompleteRow<typeof comment>[];
  taskLabelRows: CompleteRow<typeof taskLabel>[];
}

interface BuildContext {
  workspaceId: string;
  importingUserId: string;
  refToUserId: ReadonlyMap<string, string>;
  position: string;
}

function buildProjectRows(source: ExportedProject, ctx: BuildContext): ProjectRowPlan {
  const now = new Date();
  const projectId = crypto.randomUUID();

  const projectRow: CompleteRow<typeof project> = {
    id: projectId,
    workspaceId: ctx.workspaceId,
    name: source.name,
    description: source.description,
    status: source.status,
    icon: source.icon,
    coverImageKey: null,
    coverImagePosition: null,
    coverUnsplash: source.coverUnsplash,
    createdAt: new Date(source.createdAt),
    updatedAt: new Date(source.updatedAt),
    theme: source.theme,
    budget: source.budget,
    autoAssignCreator: source.autoAssignCreator,
    position: ctx.position,
  };

  const memberRows: CompleteRow<typeof projectMember>[] = [];
  const seenUserIds = new Set<string>([ctx.importingUserId]);
  for (const m of source.members) {
    const userId = ctx.refToUserId.get(m.userRef);
    if (userId === undefined || seenUserIds.has(userId)) continue;
    seenUserIds.add(userId);
    memberRows.push({
      id: crypto.randomUUID(),
      projectId,
      userId,
      role: m.role,
      addedAt: now,
    });
  }
  memberRows.push({
    id: crypto.randomUUID(),
    projectId,
    userId: ctx.importingUserId,
    role: "admin",
    addedAt: now,
  });

  const groupIdByOld = new Map<string, string>(
    source.taskGroups.map((g) => [g.id, crypto.randomUUID()])
  );
  const groupRows: CompleteRow<typeof taskGroup>[] = source.taskGroups.map((g) => ({
    id: requireMapped(groupIdByOld, g.id, "task group"),
    projectId,
    name: g.name,
    color: g.color,
    isCompletionGroup: g.isCompletionGroup,
    position: g.position,
    createdAt: new Date(g.createdAt),
    updatedAt: new Date(g.updatedAt),
  }));

  const labelIdByOld = new Map<string, string>(
    source.labels.map((l) => [l.id, crypto.randomUUID()])
  );
  const labelRows: CompleteRow<typeof label>[] = source.labels.map((l) => ({
    id: requireMapped(labelIdByOld, l.id, "label"),
    projectId,
    name: l.name,
    color: l.color,
    createdAt: new Date(l.createdAt),
  }));

  const taskIdByOld = new Map<string, string>(source.tasks.map((t) => [t.id, crypto.randomUUID()]));
  const seriesIdByOld = new Map<string, string>();

  const taskRows: CompleteRow<typeof task>[] = parentsFirst(source.tasks).map((t) => {
    const newGroupId = groupIdByOld.get(t.taskGroupId);
    if (newGroupId === undefined) {
      throw new Error(
        `Task "${t.title}" references task group "${t.taskGroupId}", which does not exist in project "${source.name}"`
      );
    }
    return {
      id: requireMapped(taskIdByOld, t.id, "task"),
      projectId,
      taskGroupId: newGroupId,
      title: t.title,
      description: t.description,
      assigneeId: t.assigneeRef !== null ? (ctx.refToUserId.get(t.assigneeRef) ?? null) : null,
      priority: t.priority,
      completed: t.completed,
      completedAt: t.completedAt !== null ? new Date(t.completedAt) : null,
      completedBy:
        t.completedByRef !== null ? (ctx.refToUserId.get(t.completedByRef) ?? null) : null,
      startDate: t.startDate !== null ? new Date(t.startDate) : null,
      dueDate: t.dueDate !== null ? new Date(t.dueDate) : null,
      cost: t.cost,
      icon: t.icon,
      coverImageKey: null,
      coverImagePosition: null,
      coverUnsplash: t.coverUnsplash,
      recurrenceRule: t.recurrenceRule !== null ? JSON.stringify(t.recurrenceRule) : null,
      recurrenceParentId:
        t.recurrenceParentId !== null ? (taskIdByOld.get(t.recurrenceParentId) ?? null) : null,
      recurrenceSeriesId:
        t.recurrenceSeriesId !== null ? remapSeriesId(seriesIdByOld, t.recurrenceSeriesId) : null,
      sourceUid: t.sourceUid,
      position: t.position,
      createdAt: new Date(t.createdAt),
      updatedAt: new Date(t.updatedAt),
    };
  });

  const subtaskRows: CompleteRow<typeof subtask>[] = [];
  const commentRows: CompleteRow<typeof comment>[] = [];
  const taskLabelRows: CompleteRow<typeof taskLabel>[] = [];
  for (const t of source.tasks) {
    const newTaskId = requireMapped(taskIdByOld, t.id, "task");
    for (const s of t.subtasks) {
      subtaskRows.push({
        id: crypto.randomUUID(),
        taskId: newTaskId,
        title: s.title,
        completed: s.completed,
        position: s.position,
        createdAt: new Date(s.createdAt),
      });
    }
    for (const c of t.comments) {
      commentRows.push({
        id: crypto.randomUUID(),
        taskId: newTaskId,
        authorId: c.authorRef !== null ? (ctx.refToUserId.get(c.authorRef) ?? null) : null,
        body: c.body,
        createdAt: new Date(c.createdAt),
        updatedAt: new Date(c.updatedAt),
      });
    }
    for (const oldLabelId of t.labelIds) {
      const newLabelId = labelIdByOld.get(oldLabelId);
      if (newLabelId === undefined) continue;
      taskLabelRows.push({
        id: crypto.randomUUID(),
        taskId: newTaskId,
        labelId: newLabelId,
        createdAt: now,
      });
    }
  }

  return {
    projectId,
    projectRow,
    memberRows,
    groupRows,
    labelRows,
    taskRows,
    subtaskRows,
    commentRows,
    taskLabelRows,
  };
}

// Not file order: D1 checks the recurrence parent key after each INSERT, not at the end.
function parentsFirst(tasks: readonly ExportedTask[]): ExportedTask[] {
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const ordered = new Set<ExportedTask>();
  for (const start of tasks) {
    const ancestry = new Set<ExportedTask>();
    let next: ExportedTask | undefined = start;
    while (next && !ordered.has(next) && !ancestry.has(next)) {
      ancestry.add(next);
      next = next.recurrenceParentId === null ? undefined : taskById.get(next.recurrenceParentId);
    }
    for (const t of [...ancestry].reverse()) ordered.add(t);
  }
  return [...ordered];
}

function remapSeriesId(seriesIdByOld: Map<string, string>, oldId: string): string {
  const existing = seriesIdByOld.get(oldId);
  if (existing !== undefined) return existing;
  const fresh = crypto.randomUUID();
  seriesIdByOld.set(oldId, fresh);
  return fresh;
}

function requireMapped(map: ReadonlyMap<string, string>, oldId: string, kind: string): string {
  const mapped = map.get(oldId);
  if (mapped === undefined) {
    throw new Error(`Internal import error: no remapped id for ${kind} "${oldId}"`);
  }
  return mapped;
}

async function nextProjectPositions(
  db: Database,
  workspaceId: string,
  count: number
): Promise<string[]> {
  if (count === 0) return [];
  const [last] = await db
    .select({ position: project.position })
    .from(project)
    .where(eq(project.workspaceId, workspaceId))
    .orderBy(desc(project.position))
    .limit(1);
  return generateNKeysBetween(last?.position ?? null, null, count);
}

function zeroCounts(): ImportCounts {
  return { projects: 0, taskGroups: 0, tasks: 0, labels: 0, subtasks: 0, comments: 0 };
}

function addProjectToCounts(counts: ImportCounts, p: ExportedProject): void {
  counts.projects += 1;
  counts.taskGroups += p.taskGroups.length;
  counts.labels += p.labels.length;
  counts.tasks += p.tasks.length;
  for (const t of p.tasks) {
    counts.subtasks += t.subtasks.length;
    counts.comments += t.comments.length;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
