import { localToday, toCalendarDay } from "@/shared/lib/calendar-day";
import type { TaskLabelInfo } from "@/shared/schemas/label";
import type { ProjectMember, Task, TaskGroup } from "@/shared/types/api";
import { TASK_PRIORITIES, type TaskPriority } from "@/shared/types/roles";
import { sortByPosition } from "@/web/lib/sort-by-position";
import { addDays, endOfMonth, endOfWeek, isOverdue } from "@/web/util/date";
import { getPriorityLabel } from "@/web/util/task-display";

export type GroupingMode = "dueDate" | "priority" | "taskGroup" | "assignee" | "label";

const VALID_GROUPING_MODES: ReadonlySet<string> = new Set<GroupingMode>([
  "dueDate",
  "priority",
  "taskGroup",
  "assignee",
  "label",
]);

export function parseGroupingMode(raw: string | null): GroupingMode {
  return raw && VALID_GROUPING_MODES.has(raw) ? (raw as GroupingMode) : "dueDate";
}

export interface TimelineGroupMeta {
  color?: string;
  priority?: TaskPriority;
  avatarUrl?: string;
  avatarName?: string;
  icon?: "overdue" | "unscheduled" | "unassigned" | "unlabeled";
}

export interface TimelineGroup {
  label: string;
  key: string;
  tasks: TimelineTask[];
  meta?: TimelineGroupMeta;
}

export type TimelineTask = Pick<
  Task,
  | "id"
  | "title"
  | "completed"
  | "priority"
  | "dueDate"
  | "assigneeId"
  | "assigneeName"
  | "assigneeAvatarUrl"
  | "taskGroupId"
  | "projectId"
  | "position"
  | "labels"
>;

function groupTasksIntoBuckets(tasks: TimelineTask[]): TimelineGroup[] {
  const today = localToday();
  const thisWeekEnd = endOfWeek(today);
  const nextWeekEnd = addDays(thisWeekEnd, 7);
  const monthEnd = endOfMonth(today);

  const bucket = (key: string, label: string, meta?: TimelineGroupMeta): TimelineGroup => ({
    key,
    label,
    tasks: [],
    meta,
  });
  const overdue = bucket("overdue", "Overdue", { icon: "overdue" });
  const earlier = bucket("earlier", "Earlier");
  const dueToday = bucket("today", "Today");
  const thisWeek = bucket("this-week", "This Week");
  const nextWeek = bucket("next-week", "Next Week");
  const thisMonth = bucket("this-month", "This Month");
  const later = bucket("later", "Later");
  const unscheduled = bucket("unscheduled", "Unscheduled", { icon: "unscheduled" });

  function bucketFor(task: TimelineTask): TimelineGroup {
    const due = toCalendarDay(task.dueDate);
    if (!due) return unscheduled;
    if (due < today) return isOverdue(task) ? overdue : earlier;
    if (due === today) return dueToday;
    if (due <= thisWeekEnd) return thisWeek;
    if (due <= nextWeekEnd) return nextWeek;
    if (due <= monthEnd) return thisMonth;
    return later;
  }

  for (const task of tasks) bucketFor(task).tasks.push(task);

  return [overdue, earlier, dueToday, thisWeek, nextWeek, thisMonth, later, unscheduled].filter(
    (b) => b.tasks.length > 0
  );
}

function groupTasksByPriority(tasks: TimelineTask[]): TimelineGroup[] {
  const groups: TimelineGroup[] = TASK_PRIORITIES.map((p) => ({
    label: getPriorityLabel(p),
    key: `priority-${p}`,
    tasks: [],
    meta: { priority: p },
  }));

  const indexMap = new Map(TASK_PRIORITIES.map((p, i) => [p, i]));

  for (const task of tasks) {
    const idx = indexMap.get(task.priority) ?? TASK_PRIORITIES.length - 1;
    groups[idx].tasks.push(task);
  }

  return groups.filter((g) => g.tasks.length > 0);
}

function groupTasksByTaskGroup(tasks: TimelineTask[], taskGroups: TaskGroup[]): TimelineGroup[] {
  const sorted = sortByPosition(taskGroups);

  const groups: TimelineGroup[] = sorted.map((tg) => ({
    label: tg.name,
    key: `group-${tg.id}`,
    tasks: [],
    meta: { color: tg.color ?? undefined },
  }));

  const indexMap = new Map(sorted.map((tg, i) => [tg.id, i]));

  for (const task of tasks) {
    const idx = indexMap.get(task.taskGroupId);
    if (idx !== undefined) {
      groups[idx].tasks.push(task);
    }
  }

  return groups.filter((g) => g.tasks.length > 0);
}

function groupTasksByAssignee(tasks: TimelineTask[], members: ProjectMember[]): TimelineGroup[] {
  const sorted = [...members].sort((a, b) => a.user.name.localeCompare(b.user.name));

  const groups: TimelineGroup[] = sorted.map((m) => ({
    label: m.user.name,
    key: `assignee-${m.userId}`,
    tasks: [],
    meta: { avatarName: m.user.name, avatarUrl: m.user.image ?? undefined },
  }));

  const unassigned: TimelineGroup = {
    label: "Unassigned",
    key: "assignee-unassigned",
    tasks: [],
    meta: { icon: "unassigned" },
  };

  const indexMap = new Map(sorted.map((m, i) => [m.userId, i]));

  for (const task of tasks) {
    if (!task.assigneeId) {
      unassigned.tasks.push(task);
      continue;
    }
    const idx = indexMap.get(task.assigneeId);
    if (idx !== undefined) {
      groups[idx].tasks.push(task);
    } else {
      unassigned.tasks.push(task);
    }
  }

  const result = groups.filter((g) => g.tasks.length > 0);
  if (unassigned.tasks.length > 0) result.push(unassigned);
  return result;
}

export function groupTasksByLabel(tasks: TimelineTask[]): TimelineGroup[] {
  const labelsById = new Map<string, TaskLabelInfo>();
  for (const task of tasks) {
    for (const label of task.labels ?? []) {
      if (!labelsById.has(label.id)) labelsById.set(label.id, label);
    }
  }

  const sortedLabels = [...labelsById.values()].sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  );

  const groups: TimelineGroup[] = sortedLabels.map((l) => ({
    label: l.name,
    key: `label-${l.id}`,
    tasks: [],
    meta: { color: l.color },
  }));

  const noLabel: TimelineGroup = {
    label: "No label",
    key: "label-none",
    tasks: [],
    meta: { icon: "unlabeled" },
  };

  const indexMap = new Map(sortedLabels.map((l, i) => [l.id, i]));

  for (const task of tasks) {
    const labels = task.labels ?? [];
    if (labels.length === 0) {
      noLabel.tasks.push(task);
      continue;
    }
    for (const label of labels) {
      const idx = indexMap.get(label.id);
      if (idx !== undefined) groups[idx].tasks.push(task);
    }
  }

  const result = groups.filter((g) => g.tasks.length > 0);
  if (noLabel.tasks.length > 0) result.push(noLabel);
  return result;
}

export function groupTimelineTasks(
  mode: GroupingMode,
  tasks: TimelineTask[],
  taskGroups: TaskGroup[],
  members: ProjectMember[]
): TimelineGroup[] {
  switch (mode) {
    case "dueDate":
      return groupTasksIntoBuckets(tasks);
    case "priority":
      return groupTasksByPriority(tasks);
    case "taskGroup":
      return groupTasksByTaskGroup(tasks, taskGroups);
    case "assignee":
      return groupTasksByAssignee(tasks, members);
    case "label":
      return groupTasksByLabel(tasks);
  }
}

export function getDefaultOpenKeys(mode: GroupingMode, groups: TimelineGroup[]): string[] {
  switch (mode) {
    case "dueDate":
      return groups
        .filter((g) => ["overdue", "earlier", "today"].includes(g.key))
        .map((g) => g.key);
    case "priority":
      return groups.length > 0 ? [groups[0].key] : [];
    case "taskGroup":
    case "assignee":
    case "label":
      return groups.map((g) => g.key);
  }
}
