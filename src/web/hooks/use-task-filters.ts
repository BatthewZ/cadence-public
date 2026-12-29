import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

import { type CalendarDay, toCalendarDay } from "@/shared/lib/calendar-day";
import { TASK_FILTER_PARAM_KEYS } from "@/shared/schemas/saved-view";
import type { Task } from "@/shared/types/api";
import { TASK_PRIORITIES, type TaskPriority } from "@/shared/types/roles";

export const FILTER_NONE = "none";

export interface TaskFilters {
  assigneeIds: string[];
  priorities: TaskPriority[];
  completed: boolean | null;
  dueDateFrom: string | null;
  dueDateTo: string | null;
  noDueDate: boolean;
  labelIds: string[];
}

export interface UseTaskFilterControlsReturn {
  filters: TaskFilters;
  setFilter: <K extends keyof TaskFilters>(key: K, value: TaskFilters[K]) => void;
  setFilters: (patch: Partial<TaskFilters>) => void;
  clearFilter: (key: keyof TaskFilters) => void;
  clearFilters: () => void;
}

export interface UseTaskFiltersReturn extends UseTaskFilterControlsReturn {
  filteredTasks: Task[];
  activeFilterCount: number;
  hasActiveFilters: boolean;
}

type FilterParam = (typeof TASK_FILTER_PARAM_KEYS)[number];

const PARAM_BY_KEY: Record<keyof TaskFilters, FilterParam> = {
  assigneeIds: "assignee",
  priorities: "priority",
  completed: "completed",
  dueDateFrom: "dueDateFrom",
  dueDateTo: "dueDateTo",
  noDueDate: "noDueDate",
  labelIds: "label",
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseDateParam(raw: string | null): CalendarDay | null {
  return raw && ISO_DATE_RE.test(raw) ? toCalendarDay(raw) : null;
}

export function parsePriorities(raw: string | null): TaskPriority[] {
  if (!raw) return [];
  return raw
    .split(",")
    .filter((value): value is TaskPriority =>
      (TASK_PRIORITIES as readonly string[]).includes(value)
    );
}

function parseFilters(searchParams: URLSearchParams): TaskFilters {
  const assigneeRaw = searchParams.get("assignee");
  const completedRaw = searchParams.get("completed");

  const labelRaw = searchParams.get("label");

  return {
    assigneeIds: assigneeRaw ? assigneeRaw.split(",").filter(Boolean) : [],
    priorities: parsePriorities(searchParams.get("priority")),
    completed: completedRaw === "true" ? true : completedRaw === "false" ? false : null,
    dueDateFrom: parseDateParam(searchParams.get("dueDateFrom")),
    dueDateTo: parseDateParam(searchParams.get("dueDateTo")),
    noDueDate: searchParams.get("noDueDate") === "true",
    labelIds: labelRaw ? labelRaw.split(",").filter(Boolean) : [],
  };
}

function serializeFilterValue<K extends keyof TaskFilters>(
  key: K,
  value: TaskFilters[K]
): string | null {
  switch (key) {
    case "assigneeIds":
    case "labelIds": {
      const ids = value as string[];
      return ids.length > 0 ? ids.join(",") : null;
    }
    case "priorities": {
      const priorities = value as TaskPriority[];
      return priorities.length > 0 ? priorities.join(",") : null;
    }
    case "completed": {
      const v = value as boolean | null;
      return v !== null ? String(v) : null;
    }
    case "noDueDate": {
      return (value as boolean) ? "true" : null;
    }
    case "dueDateFrom":
    case "dueDateTo": {
      return (value as string | null) || null;
    }
    default:
      return null;
  }
}

function applyFilters(tasks: Task[], filters: TaskFilters): Task[] {
  return tasks.filter((task) => {
    if (filters.assigneeIds.length > 0) {
      const matchesAssignee =
        Boolean(task.assigneeId) && filters.assigneeIds.includes(task.assigneeId as string);
      const matchesUnassigned = filters.assigneeIds.includes(FILTER_NONE) && !task.assigneeId;
      if (!matchesAssignee && !matchesUnassigned) return false;
    }

    if (filters.priorities.length > 0 && !filters.priorities.includes(task.priority)) {
      return false;
    }

    if (filters.completed !== null && task.completed !== filters.completed) {
      return false;
    }

    const hasRange = Boolean(filters.dueDateFrom || filters.dueDateTo);
    if (hasRange || filters.noDueDate) {
      const taskDate = toCalendarDay(task.dueDate);
      const inRange =
        hasRange &&
        taskDate !== null &&
        (!filters.dueDateFrom || taskDate >= filters.dueDateFrom) &&
        (!filters.dueDateTo || taskDate <= filters.dueDateTo);
      const matchesNoDueDate = filters.noDueDate && taskDate === null;
      if (!inRange && !matchesNoDueDate) return false;
    }

    if (filters.labelIds.length > 0) {
      const taskLabelIds = (task.labels ?? []).map((l) => l.id);
      const matchesLabel = filters.labelIds.some((id) => taskLabelIds.includes(id));
      const matchesUnlabeled = filters.labelIds.includes(FILTER_NONE) && taskLabelIds.length === 0;
      if (!matchesLabel && !matchesUnlabeled) return false;
    }

    return true;
  });
}

function countActiveFilters(filters: TaskFilters): number {
  let count = 0;
  if (filters.assigneeIds.length > 0) count++;
  if (filters.priorities.length > 0) count++;
  if (filters.completed !== null) count++;
  if (filters.dueDateFrom || filters.dueDateTo || filters.noDueDate) count++;
  if (filters.labelIds.length > 0) count++;
  return count;
}

export function useTaskFilterControls(): UseTaskFilterControlsReturn {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);

  const setFilter = useCallback(
    <K extends keyof TaskFilters>(key: K, value: TaskFilters[K]) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const serialized = serializeFilterValue(key, value);
          if (serialized !== null) next.set(PARAM_BY_KEY[key], serialized);
          else next.delete(PARAM_BY_KEY[key]);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setFilters = useCallback(
    (patch: Partial<TaskFilters>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch) as [
            keyof TaskFilters,
            TaskFilters[keyof TaskFilters],
          ][]) {
            const serialized = serializeFilterValue(key, value);
            if (serialized !== null) next.set(PARAM_BY_KEY[key], serialized);
            else next.delete(PARAM_BY_KEY[key]);
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const clearFilter = useCallback(
    (key: keyof TaskFilters) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete(PARAM_BY_KEY[key]);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const param of TASK_FILTER_PARAM_KEYS) next.delete(param);
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  return useMemo(
    () => ({ filters, setFilter, setFilters, clearFilter, clearFilters }),
    [filters, setFilter, setFilters, clearFilter, clearFilters]
  );
}

export function useTaskFilters(tasks: Task[]): UseTaskFiltersReturn {
  const controls = useTaskFilterControls();
  const { filters } = controls;

  const filteredTasks = useMemo(() => applyFilters(tasks, filters), [tasks, filters]);

  const activeFilterCount = useMemo(() => countActiveFilters(filters), [filters]);

  return {
    ...controls,
    filteredTasks,
    activeFilterCount,
    hasActiveFilters: activeFilterCount > 0,
  };
}
