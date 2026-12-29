import type { Task, TaskGroup } from "@/shared/types/api";

export { sortByPosition } from "@/web/lib/sort-by-position";

export type ActiveItem = { type: "group"; group: TaskGroup } | { type: "task"; task: Task };

export function groupIdStr(id: string) {
  return `group-${id}`;
}

export function taskIdStr(id: string) {
  return `task-${id}`;
}

export function parseId(prefixedId: string): { type: "group" | "task"; id: string } {
  if (prefixedId.startsWith("group-")) {
    return { type: "group", id: prefixedId.slice(6) };
  }
  return { type: "task", id: prefixedId.slice(5) };
}

export const COLUMN_TASK_LIMIT = 30;

export const COMPLETION_COLUMN_TASK_LIMIT = 10;

export function columnTaskLimit(group: Pick<TaskGroup, "isCompletionGroup">): number {
  return group.isCompletionGroup ? COMPLETION_COLUMN_TASK_LIMIT : COLUMN_TASK_LIMIT;
}
