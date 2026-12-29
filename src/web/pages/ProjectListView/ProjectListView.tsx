import { CheckCircle2, CircleDot } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { toCalendarDay } from "@/shared/lib/calendar-day";
import type { Task } from "@/shared/types/api";
import type { TaskPriority } from "@/shared/types/roles";
import { SearchInput } from "@/web/components/form/SearchInput";
import { Row, Stack } from "@/web/components/layout";
import { BulkActionBar } from "@/web/components/task/bulk-actions/BulkActionBar";
import { Avatar } from "@/web/components/ui/Avatar";
import { Badge } from "@/web/components/ui/Badge";
import { type ColumnDef, DataTable } from "@/web/components/ui/DataTable";
import { EmptyState, EmptyStateDescription, EmptyStateTitle } from "@/web/components/ui/EmptyState";
import { useProject } from "@/web/contexts/ProjectContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { FILTER_NONE, useTaskFilters } from "@/web/hooks/use-task-filters";
import { toggleArrayValue } from "@/web/util/array";
import { formatDay } from "@/web/util/date";
import { getPriorityBadgeVariant, getPriorityLabel, priorityRank } from "@/web/util/task-display";

export default function ProjectListView() {
  const { project, tasks, taskGroups } = useProject();
  const { canEditTasks } = useProjectPermissions(project.id);
  const {
    filters,
    setFilter,
    filteredTasks: filterBarTasks,
    hasActiveFilters,
  } = useTaskFilters(tasks);
  const { members } = useWorkspace();
  useDocumentTitle(`${project.name} — List`);
  const [, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string | number>>(new Set());
  const selectedIds = useMemo(() => new Set(Array.from(selectedKeys, String)), [selectedKeys]);

  const groupMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of taskGroups) {
      map.set(g.id, g.name);
    }
    return map;
  }, [taskGroups]);

  const memberMap = useMemo(() => {
    const map = new Map<string, { name: string; image?: string | null }>();
    for (const m of members) {
      const name = m.user?.name ?? "Unknown";
      const image = m.user?.image ?? null;
      const userId = m.userId ?? m.id;
      map.set(userId, { name, image });
    }
    return map;
  }, [members]);

  const assigneeName = useCallback(
    (assigneeId: string) => memberMap.get(assigneeId)?.name ?? "Unknown",
    [memberMap]
  );

  const filteredTasks = useMemo(() => {
    if (!search.trim()) return filterBarTasks;
    const q = search.toLowerCase();
    return filterBarTasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.assigneeId && memberMap.get(t.assigneeId)?.name.toLowerCase().includes(q)) ||
        (t.taskGroupId && groupMap.get(t.taskGroupId)?.toLowerCase().includes(q))
    );
  }, [filterBarTasks, search, memberMap, groupMap]);

  const openTask = useCallback(
    (taskId: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("task", taskId);
        return next;
      });
    },
    [setSearchParams]
  );

  const togglePriorityFilter = useCallback(
    (priority: TaskPriority) => {
      setFilter("priorities", toggleArrayValue(filters.priorities, priority));
    },
    [filters.priorities, setFilter]
  );

  const toggleAssigneeFilter = useCallback(
    (assigneeId: string) => {
      setFilter("assigneeIds", toggleArrayValue(filters.assigneeIds, assigneeId));
    },
    [filters.assigneeIds, setFilter]
  );

  const columns: ColumnDef<Task>[] = useMemo(
    () => [
      {
        key: "title",
        header: "Title",
        sortable: true,
        render: (row) => (
          <button
            type="button"
            className="text-left text-accent hover:underline font-semibold cursor-pointer bg-transparent border-none p-0"
            onClick={() => openTask(row.id)}
          >
            {row.title}
          </button>
        ),
      },
      {
        key: "taskGroupId",
        header: "Group",
        sortable: true,
        sortValue: (row) => groupMap.get(row.taskGroupId),
        render: (row) => {
          const name = row.taskGroupId ? groupMap.get(row.taskGroupId) : null;
          return name ? <Badge>{name}</Badge> : <span className="text-fg-muted">-</span>;
        },
      },
      {
        key: "assigneeId",
        header: "Assigned to",
        sortable: true,
        sortValue: (row) => row.assigneeId && assigneeName(row.assigneeId),
        render: (row) => {
          if (!row.assigneeId) {
            return (
              <button
                type="button"
                aria-label="Filter by assignee: Unassigned"
                className="text-fg-muted cursor-pointer bg-transparent border-none p-0 hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleAssigneeFilter(FILTER_NONE);
                }}
              >
                Unassigned
              </button>
            );
          }
          const member = memberMap.get(row.assigneeId);
          const assigneeId = row.assigneeId;
          const name = assigneeName(assigneeId);
          return (
            <button
              type="button"
              aria-label={`Filter by assignee: ${name}`}
              className={`flex items-center gap-r5 cursor-pointer bg-transparent border-none p-0 hover:underline ${
                member ? "" : "text-fg-muted"
              }`}
              onClick={(e) => {
                e.stopPropagation();
                toggleAssigneeFilter(assigneeId);
              }}
            >
              {member && <Avatar size="xs" name={member.name} src={member.image} />}
              <span>{name}</span>
            </button>
          );
        },
      },
      {
        key: "priority",
        header: "Priority",
        sortable: true,
        sortValue: (row) => priorityRank(row.priority),
        render: (row) => (
          <button
            type="button"
            aria-label={`Filter by priority: ${getPriorityLabel(row.priority)}`}
            className="cursor-pointer bg-transparent border-none p-0 rounded-sm transition-shadow hover:ring-2 hover:ring-accent/50"
            onClick={(e) => {
              e.stopPropagation();
              togglePriorityFilter(row.priority);
            }}
          >
            <Badge variant={getPriorityBadgeVariant(row.priority)}>
              {getPriorityLabel(row.priority)}
            </Badge>
          </button>
        ),
      },
      {
        key: "completed",
        header: "Status",
        sortable: true,
        render: (row) =>
          row.completed ? (
            <span className="inline-flex items-center gap-1.5 text-status-success font-medium text-[0.8125rem]">
              <CheckCircle2 size={14} />
              Done
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-fg-muted text-[0.8125rem]">
              <CircleDot size={14} />
              Active
            </span>
          ),
      },
      {
        key: "dueDate",
        header: "Due Date",
        sortable: true,
        sortValue: (row) => toCalendarDay(row.dueDate),
        render: (row) => <span className="text-fg-secondary">{formatDay(row.dueDate) ?? "-"}</span>,
      },
    ],
    [groupMap, memberMap, assigneeName, openTask, togglePriorityFilter, toggleAssigneeFilter]
  );

  return (
    <Stack gap="r4">
      <Row justify="between" align="center">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tasks..." />
      </Row>

      {tasks.length === 0 ? (
        <EmptyState size="lg">
          <EmptyStateTitle>No tasks yet</EmptyStateTitle>
          <EmptyStateDescription>Create your first task to get started.</EmptyStateDescription>
        </EmptyState>
      ) : (
        <DataTable<Task>
          data={filteredTasks}
          columns={columns}
          rowKey={(row) => row.id}
          selectable={canEditTasks}
          selectedKeys={canEditTasks ? selectedKeys : undefined}
          onSelectionChange={setSelectedKeys}
          emptyContent={
            <EmptyState size="md">
              <EmptyStateTitle>No matching tasks</EmptyStateTitle>
              <EmptyStateDescription>
                {hasActiveFilters
                  ? "Try changing or clearing your filters."
                  : "Try adjusting your search query."}
              </EmptyStateDescription>
            </EmptyState>
          }
        />
      )}
      <BulkActionBar
        selectedIds={selectedIds}
        onClearSelection={() => setSelectedKeys(new Set())}
      />
    </Stack>
  );
}
