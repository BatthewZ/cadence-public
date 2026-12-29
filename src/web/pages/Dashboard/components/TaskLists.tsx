import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import type { TimeBucket } from "@/shared/lib/time-bucket";
import { Row, Stack } from "@/web/components/layout";
import {
  Accordion,
  Badge,
  Button,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Skeleton,
  Text,
} from "@/web/components/ui";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { api } from "@/web/lib/api/client";
import { useSession } from "@/web/lib/auth/auth-client";
import { queryKeys } from "@/web/lib/query-keys";
import { shownInMyTasks, shownInUpcoming } from "@/web/lib/writes/task-lists";
import { formatDueDate, isOverdue } from "@/web/util/date";
import { getPriorityBadgeVariant, getPriorityLabel } from "@/web/util/task-display";

import type { DashboardTask, MyTasksResponse, UpcomingResponse } from "./types";
import { normalizeTask } from "./types";

const BUCKET_LABELS: Record<TimeBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  this_week: "This Week",
  next_week: "Next Week",
  this_month: "This Month",
  later: "Later",
};

function TaskRow({
  task,
  onTaskClick,
}: {
  task: DashboardTask;
  onTaskClick: (taskId: string) => void;
}) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-r5 py-r5 text-left hover:bg-surface-1 rounded-md transition-colors"
      onClick={() => onTaskClick(task.id)}
    >
      <Text variant="body-2" className="flex-1 truncate">
        {task.title}
      </Text>
      <Text variant="body-3" color="muted" className="shrink-0">
        {task.project.name}
      </Text>
      {task.dueDate && (
        <Text
          variant="body-3"
          color={isOverdue(task) ? "primary" : "secondary"}
          className={`shrink-0 ${isOverdue(task) ? "text-status-error" : ""}`}
        >
          {formatDueDate(task)}
        </Text>
      )}
    </button>
  );
}

function TimeGroupedTaskList({ onTaskClick }: { onTaskClick: (taskId: string) => void }) {
  const { workspace } = useWorkspace();
  const {
    data,
    isLoading: loading,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<UpcomingResponse>({
    queryKey: queryKeys.workspaces.dashboardUpcoming(workspace.id),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "50" });
      if (pageParam) params.set("cursor", pageParam as string);
      return api.get<UpcomingResponse>(
        `/api/workspaces/${workspace.id}/dashboard/upcoming?${params.toString()}`,
        { signal }
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialPageParam: undefined as string | undefined,
  });

  if (loading) {
    return (
      <Stack gap="r4">
        {Array.from({ length: 2 }, (_, i) => (
          <Stack key={i} gap="r5">
            <Skeleton variant="text" className="h-5 w-28" />
            {Array.from({ length: 3 }, (_, j) => (
              <Row key={j} align="center" gap="r5" className="py-r5">
                <Skeleton variant="rounded" className="h-5 w-14 shrink-0" />
                <Skeleton variant="text" className="h-4 flex-1" />
                <Skeleton variant="text" className="h-4 w-16 shrink-0" />
              </Row>
            ))}
          </Stack>
        ))}
      </Stack>
    );
  }

  if (error) {
    return <QueryErrorRetry message="Failed to load upcoming tasks." onRetry={refetch} />;
  }

  const listed = data?.pages.flatMap((page) => Object.values(page.buckets).flat()) ?? [];
  const buckets = shownInUpcoming(listed);
  const nonEmptyBuckets = (Object.keys(BUCKET_LABELS) as TimeBucket[]).filter(
    (bucket) => buckets[bucket].length > 0
  );

  if (nonEmptyBuckets.length === 0) {
    return (
      <EmptyState size="md">
        <EmptyStateTitle>No upcoming tasks</EmptyStateTitle>
        <EmptyStateDescription>
          Tasks with due dates will appear here grouped by time.
        </EmptyStateDescription>
      </EmptyState>
    );
  }

  const defaultOpen = nonEmptyBuckets.filter(
    (bucket) => bucket === "overdue" || bucket === "today"
  );

  return (
    <>
      <Accordion mode="multiple" defaultValue={defaultOpen}>
        {nonEmptyBuckets.map((bucket) => (
          <Accordion.Item key={bucket} value={bucket}>
            <Accordion.Trigger>
              <Row gap="r5" align="center">
                <span>{BUCKET_LABELS[bucket]}</span>
                <Badge variant={bucket === "overdue" ? "error" : "default"}>
                  {buckets[bucket].length}
                </Badge>
              </Row>
            </Accordion.Trigger>
            <Accordion.Content>
              <Stack gap="r6">
                {buckets[bucket].map((task) => (
                  <TaskRow key={task.id} task={normalizeTask(task)} onTaskClick={onTaskClick} />
                ))}
              </Stack>
            </Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion>
      {hasNextPage && (
        <div className="flex justify-center mt-r4">
          <Button
            variant="ghost"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? "Loading..." : "Load more tasks"}
          </Button>
        </div>
      )}
    </>
  );
}

const MY_TASKS_PREVIEW_LIMIT = 5;

function MyTasksPreview({ onTaskClick }: { onTaskClick: (taskId: string) => void }) {
  const { workspace } = useWorkspace();
  const { data: session } = useSession();
  const {
    data,
    isLoading: loading,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.workspaces.dashboardMyTasksPreview(workspace.id),
    queryFn: ({ signal }) =>
      api.get<MyTasksResponse>(`/api/workspaces/${workspace.id}/dashboard/my-tasks`, { signal }),
  });

  if (loading) {
    return (
      <Stack gap="r6">
        {Array.from({ length: 3 }, (_, i) => (
          <Row key={i} align="center" gap="r5" className="py-r5">
            <Skeleton variant="rounded" className="h-5 w-14 shrink-0" />
            <Skeleton variant="text" className="h-4 flex-1" />
            <Skeleton variant="rounded" className="h-5 w-20 shrink-0" />
            <Skeleton variant="text" className="h-4 w-16 shrink-0" />
          </Row>
        ))}
      </Stack>
    );
  }

  if (error) {
    return <QueryErrorRetry message="Failed to load tasks." onRetry={refetch} />;
  }

  const allTasks = shownInMyTasks(data?.tasks ?? [], session?.user.id).map(normalizeTask);
  const previewTasks = allTasks.slice(0, MY_TASKS_PREVIEW_LIMIT);

  if (allTasks.length === 0) {
    return (
      <EmptyState size="md">
        <EmptyStateTitle>No tasks assigned</EmptyStateTitle>
        <EmptyStateDescription>Tasks assigned to you will appear here.</EmptyStateDescription>
      </EmptyState>
    );
  }

  return (
    <Stack gap="r6">
      {previewTasks.map((task) => (
        <button
          key={task.id}
          type="button"
          className="flex w-full items-center gap-r5 py-r5 text-left hover:bg-surface-1 rounded-md transition-colors"
          onClick={() => onTaskClick(task.id)}
        >
          <Badge variant={getPriorityBadgeVariant(task.priority)} className="shrink-0">
            {getPriorityLabel(task.priority)}
          </Badge>
          <Text variant="body-2" className="flex-1 truncate">
            {task.title}
          </Text>
          <Text variant="body-3" color="muted" className="shrink-0">
            {task.project.name}
          </Text>
          {task.dueDate && (
            <Text
              variant="body-3"
              color={isOverdue(task) ? "primary" : "secondary"}
              className={`shrink-0 ${isOverdue(task) ? "text-status-error" : ""}`}
            >
              {formatDueDate(task)}
            </Text>
          )}
        </button>
      ))}
    </Stack>
  );
}

export { MyTasksPreview, TaskRow, TimeGroupedTaskList };
