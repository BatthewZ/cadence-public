import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { toCalendarDay } from "@/shared/lib/calendar-day";
import type { TaskPriority } from "@/shared/types/roles";
import { Container, Row, Stack } from "@/web/components/layout";
import type { DueDateFilterValue } from "@/web/components/project/filters/DueDateFilter";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import { isUnavailableOffline, loadStatus } from "@/web/components/sync/use-online-only";
import { TaskCheckbox } from "@/web/components/task/TaskCheckbox";
import { TaskDetailDialog } from "@/web/components/task/TaskDetailDialog";
import {
  Badge,
  Button,
  type ColumnDef,
  DataTable,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Tabs,
  Text,
} from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { usePrefersReducedMotion } from "@/web/hooks/use-reduced-motion";
import { FILTER_NONE, parseDateParam, parsePriorities } from "@/web/hooks/use-task-filters";
import { useWorkspaceLabels } from "@/web/hooks/use-workspace-labels";
import { useWorkspaceProjects } from "@/web/hooks/use-workspace-projects";
import { useWorkspaceTaskGroups } from "@/web/hooks/use-workspace-task-groups";
import { api } from "@/web/lib/api/client";
import { useSession } from "@/web/lib/auth/auth-client";
import { queryKeys } from "@/web/lib/query-keys";
import { shownInMyTasks } from "@/web/lib/writes/task-lists";
import { completeTask } from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";
import type {
  DashboardTask,
  DashboardTaskRaw,
  MyTasksResponse,
} from "@/web/pages/Dashboard/components/types";
import { formatDueDate, isDueToday, isOverdue } from "@/web/util/date";
import { getPriorityBadgeVariant, getPriorityLabel, priorityRank } from "@/web/util/task-display";

import { MyTasksFilterBar } from "./MyTasksFilterBar";

const FADE_OUT_MS = 250;

function normalizeMyTask(t: DashboardTaskRaw): DashboardTask {
  return { ...t, project: { id: t.projectId, name: t.projectName } };
}

type FilterTab = "all" | "today" | "week" | "overdue";

const FILTER_TABS: { value: FilterTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Today" },
  { value: "week", label: "This Week" },
  { value: "overdue", label: "Overdue" },
];

function getApiPeriod(tab: FilterTab): string | undefined {
  switch (tab) {
    case "week":
      return "week";
    case "all":
    case "today":
    case "overdue":
      return undefined;
  }
}

function parseIdList(raw: string | null): string[] {
  return raw
    ? raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

function parseLabelNameList(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.length <= 30)
    .slice(0, 50);
}

const MY_TASKS_FILTER_PARAMS = [
  "project",
  "taskGroup",
  "priority",
  "dueDateFrom",
  "dueDateTo",
  "noDueDate",
  "label",
  "noLabel",
] as const;

export default function MyTasks() {
  const { workspace, members } = useWorkspace();
  const { data: session } = useSession();
  const userId = session?.user.id;
  useDocumentTitle(`${workspace.name} — My Tasks`);
  const reducedMotion = usePrefersReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<FilterTab>("week");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [completingIds, setCompletingIds] = useState<Set<string>>(new Set());

  const selectedProjectIds = useMemo(
    () => parseIdList(searchParams.get("project")),
    [searchParams]
  );
  const selectedTaskGroupIds = useMemo(
    () => parseIdList(searchParams.get("taskGroup")),
    [searchParams]
  );
  const selectedPriorities = useMemo(
    () => parsePriorities(searchParams.get("priority")),
    [searchParams]
  );
  const dueDateFrom = useMemo(
    () => parseDateParam(searchParams.get("dueDateFrom")),
    [searchParams]
  );
  const dueDateTo = useMemo(() => parseDateParam(searchParams.get("dueDateTo")), [searchParams]);
  const noDueDate = searchParams.get("noDueDate") === "true";
  const selectedLabelNames = useMemo(
    () => parseLabelNameList(searchParams.get("label")),
    [searchParams]
  );
  const noLabel = searchParams.get("noLabel") === "true";

  const setProjectFilter = useCallback(
    (next: string[]) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next.length > 0) params.set("project", next.join(","));
          else params.delete("project");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setTaskGroupFilter = useCallback(
    (next: string[]) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next.length > 0) params.set("taskGroup", next.join(","));
          else params.delete("taskGroup");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setPriorityFilter = useCallback(
    (next: TaskPriority[]) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next.length > 0) params.set("priority", next.join(","));
          else params.delete("priority");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setDueDateFilter = useCallback(
    (patch: Partial<DueDateFilterValue>) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (patch.from !== undefined) {
            if (patch.from) params.set("dueDateFrom", patch.from);
            else params.delete("dueDateFrom");
          }
          if (patch.to !== undefined) {
            if (patch.to) params.set("dueDateTo", patch.to);
            else params.delete("dueDateTo");
          }
          if (patch.noDueDate !== undefined) {
            if (patch.noDueDate) params.set("noDueDate", "true");
            else params.delete("noDueDate");
          }
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const setLabelFilter = useCallback(
    (next: string[]) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          const names = next.filter((n) => n !== FILTER_NONE);
          if (names.length > 0) params.set("label", names.join(","));
          else params.delete("label");
          if (next.includes(FILTER_NONE)) params.set("noLabel", "true");
          else params.delete("noLabel");
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const clearAllFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        for (const param of MY_TASKS_FILTER_PARAMS) params.delete(param);
        return params;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  const projectsQuery = useWorkspaceProjects(workspace.id);
  const projects = useMemo(
    () => (projectsQuery.data?.projects ?? []).filter((p) => p.status === "active"),
    [projectsQuery.data]
  );

  const taskGroupsQuery = useWorkspaceTaskGroups(workspace.id, selectedProjectIds);
  const taskGroups = useMemo(() => taskGroupsQuery.data?.taskGroups ?? [], [taskGroupsQuery.data]);

  const labelsQuery = useWorkspaceLabels(workspace.id);
  const labels = useMemo(() => labelsQuery.data?.labels ?? [], [labelsQuery.data]);

  useEffect(() => {
    if (selectedTaskGroupIds.length === 0) return;
    if (selectedProjectIds.length === 0) {
      setTaskGroupFilter([]);
      return;
    }
    if (!taskGroupsQuery.isSuccess) return;
    const validIds = new Set(taskGroups.map((g) => g.id));
    const pruned = selectedTaskGroupIds.filter((id) => validIds.has(id));
    if (pruned.length !== selectedTaskGroupIds.length) {
      setTaskGroupFilter(pruned);
    }
  }, [
    selectedProjectIds,
    selectedTaskGroupIds,
    taskGroups,
    taskGroupsQuery.isSuccess,
    setTaskGroupFilter,
  ]);

  const apiPeriod = getApiPeriod(activeTab);
  const myTasksQueryKey = useMemo(
    () =>
      queryKeys.workspaces.dashboardMyTasks(
        workspace.id,
        apiPeriod ?? "all",
        selectedProjectIds,
        selectedTaskGroupIds,
        {
          priorities: selectedPriorities,
          dueDateFrom,
          dueDateTo,
          noDueDate,
          labelNames: selectedLabelNames,
          noLabel,
        }
      ),
    [
      workspace.id,
      apiPeriod,
      selectedProjectIds,
      selectedTaskGroupIds,
      selectedPriorities,
      dueDateFrom,
      dueDateTo,
      noDueDate,
      selectedLabelNames,
      noLabel,
    ]
  );

  const myTasksQuery = useInfiniteQuery<MyTasksResponse>({
    queryKey: myTasksQueryKey,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "50" });
      if (apiPeriod) params.set("period", apiPeriod);
      if (pageParam) params.set("cursor", pageParam as string);
      if (selectedProjectIds.length > 0) {
        params.set("projectIds", selectedProjectIds.join(","));
      }
      if (selectedTaskGroupIds.length > 0) {
        params.set("taskGroupIds", selectedTaskGroupIds.join(","));
      }
      if (selectedPriorities.length > 0) {
        params.set("priority", selectedPriorities.join(","));
      }
      if (dueDateFrom) params.set("dueDateFrom", dueDateFrom);
      if (dueDateTo) params.set("dueDateTo", dueDateTo);
      if (noDueDate) params.set("noDueDate", "true");
      if (selectedLabelNames.length > 0) {
        params.set("labelNames", selectedLabelNames.join(","));
      }
      if (noLabel) params.set("noLabel", "true");
      return api.get<MyTasksResponse>(
        `/api/workspaces/${workspace.id}/dashboard/my-tasks?${params.toString()}`,
        { signal }
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialPageParam: undefined as string | undefined,
  });
  const {
    data,
    isLoading: loading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = myTasksQuery;
  const unavailableOffline = isUnavailableOffline(myTasksQuery);

  const allTasks = useMemo(
    () => shownInMyTasks(data?.pages.flatMap((p) => p.tasks) ?? [], userId).map(normalizeMyTask),
    [data?.pages, userId]
  );

  const filteredTasks = useMemo(() => {
    switch (activeTab) {
      case "today":
        return allTasks.filter((t) => isDueToday(t.dueDate));
      case "overdue":
        return allTasks.filter(isOverdue);
      default:
        return allTasks;
    }
  }, [allTasks, activeTab]);

  const tabCounts = useMemo(() => {
    const todayCount = allTasks.filter((t) => isDueToday(t.dueDate)).length;
    const overdueCount = allTasks.filter(isOverdue).length;
    return {
      all: allTasks.length,
      today: todayCount,
      week: activeTab === "week" ? allTasks.length : null,
      overdue: overdueCount,
    };
  }, [allTasks, activeTab]);

  const complete = useWrite(completeTask);
  const handleCompleteTask = useCallback(
    async (task: DashboardTask) => {
      if (completingIds.has(task.id)) return;
      setCompletingIds((prev) => new Set(prev).add(task.id));
      if (!reducedMotion) await new Promise((resolve) => setTimeout(resolve, FADE_OUT_MS));
      const completing = complete({ task, workspaceId: workspace.id, complete: true });
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
      await completing;
    },
    [completingIds, reducedMotion, workspace.id, complete]
  );

  const columns = useMemo<ColumnDef<DashboardTask>[]>(
    () => [
      {
        key: "complete",
        header: "",
        width: "40px",
        render: (row) => (
          <div
            className="flex items-center"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <TaskCheckbox
              size="sm"
              checked={completingIds.has(row.id)}
              disabled={completingIds.has(row.id)}
              onChange={() => void handleCompleteTask(row)}
              aria-label={`Complete task: ${row.title}`}
            />
          </div>
        ),
      },
      {
        key: "title",
        header: "Task",
        render: (row) => (
          <button
            type="button"
            className="text-left text-fg-primary hover:underline font-medium"
            onClick={() => setSelectedTaskId(row.id)}
          >
            {row.title}
          </button>
        ),
      },
      {
        key: "project",
        header: "Project",
        render: (row) => <Badge variant="default">{row.project.name}</Badge>,
      },
      {
        key: "priority",
        header: "Priority",
        sortable: true,
        sortValue: (row) => priorityRank(row.priority),
        render: (row) => (
          <Badge variant={getPriorityBadgeVariant(row.priority)}>
            {getPriorityLabel(row.priority)}
          </Badge>
        ),
      },
      {
        key: "dueDate",
        header: "Due Date",
        sortable: true,
        sortValue: (row) => toCalendarDay(row.dueDate),
        render: (row) => (
          <Text
            variant="body-3"
            as="span"
            color={isOverdue(row) ? "primary" : "secondary"}
            className={isOverdue(row) ? "text-status-error" : ""}
          >
            {formatDueDate(row)}
          </Text>
        ),
      },
    ],
    [setSelectedTaskId, completingIds, handleCompleteTask]
  );

  return (
    <Container size="xl" className="py-r2">
      <Stack gap="r3">
        <Breadcrumbs>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
            {workspace.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item current>My Tasks</Breadcrumbs.Item>
        </Breadcrumbs>
        <Row justify="between" align="center">
          <Text variant="h3">My Tasks</Text>
          {!loading && !unavailableOffline && (
            <Text variant="body-2" color="muted">
              {filteredTasks.length} {filteredTasks.length === 1 ? "task" : "tasks"}
            </Text>
          )}
        </Row>

        <MyTasksFilterBar
          projects={projects}
          taskGroups={taskGroups}
          labels={labels}
          selectedProjectIds={selectedProjectIds}
          selectedTaskGroupIds={selectedTaskGroupIds}
          selectedPriorities={selectedPriorities}
          dueDateFrom={dueDateFrom}
          dueDateTo={dueDateTo}
          noDueDate={noDueDate}
          selectedLabelNames={selectedLabelNames}
          noLabel={noLabel}
          onProjectsChange={setProjectFilter}
          onTaskGroupsChange={setTaskGroupFilter}
          onPrioritiesChange={setPriorityFilter}
          onDueDateChange={setDueDateFilter}
          onLabelsChange={setLabelFilter}
          onClearAll={clearAllFilters}
          projectsLoading={projectsQuery.isLoading}
          taskGroupsLoading={taskGroupsQuery.isLoading}
        />
        <ListNotice
          what="Projects"
          status={loadStatus(projectsQuery)}
          retry={() => void projectsQuery.refetch()}
        />

        <Tabs
          defaultValue="week"
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as FilterTab)}
          variant="underline"
        >
          <Tabs.List>
            {FILTER_TABS.map((tab) => {
              const isActive = activeTab === tab.value;
              const count = tab.value === "week" ? tabCounts.week : tabCounts[tab.value];
              const isOverdueTab = tab.value === "overdue";
              const hasOverdue = isOverdueTab && (tabCounts.overdue ?? 0) > 0;

              return (
                <Tabs.Tab key={tab.value} value={tab.value} className="gap-1.5">
                  {isOverdueTab && hasOverdue && (
                    <AlertTriangle size={14} className={isActive ? "" : "text-status-error"} />
                  )}
                  {tab.label}
                  {count != null && !loading && !unavailableOffline && (
                    <span
                      className={[
                        "ml-1 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 rounded-full text-xs font-semibold",
                        hasOverdue
                          ? "bg-status-error/10 text-status-error"
                          : "bg-surface-2 text-fg-muted",
                      ].join(" ")}
                    >
                      {count}
                    </span>
                  )}
                </Tabs.Tab>
              );
            })}
          </Tabs.List>
        </Tabs>

        {isError && !unavailableOffline && (
          <QueryErrorRetry message="Failed to load tasks." onRetry={refetch} />
        )}

        {unavailableOffline ? (
          <OfflineUnavailable what="This view of your tasks" />
        ) : (
          <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <DataTable<DashboardTask>
              data={filteredTasks}
              columns={columns}
              rowKey={(row) => row.id}
              loading={loading}
              rowClassName={(row) =>
                completingIds.has(row.id)
                  ? "opacity-0 transition-all duration-200 ease-out"
                  : "transition-all duration-200"
              }
              emptyContent={
                <EmptyState size="md">
                  <EmptyStateTitle>No tasks assigned to you</EmptyStateTitle>
                  <EmptyStateDescription>
                    Tasks assigned to you will appear here
                  </EmptyStateDescription>
                </EmptyState>
              }
            />
          </div>
        )}

        {hasNextPage && (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? "Loading..." : "Load more tasks"}
            </Button>
          </div>
        )}
      </Stack>

      {selectedTaskId && (
        <TaskDetailDialog
          taskId={selectedTaskId}
          members={members}
          open={!!selectedTaskId}
          onClose={() => setSelectedTaskId(null)}
        />
      )}
    </Container>
  );
}
