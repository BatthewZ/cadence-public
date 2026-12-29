import { useNavigate } from "react-router-dom";

import { daysBetween, localToday, toCalendarDay } from "@/shared/lib/calendar-day";
import { Stack } from "@/web/components/layout";
import {
  Badge,
  Card,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Text,
} from "@/web/components/ui";
import type { ProjectDashboardData } from "@/web/hooks/use-project-dashboard";
import { formatDueDate, isOverdue } from "@/web/util/date";
import { getPriorityBadgeVariant } from "@/web/util/task-display";

const MAX_UPCOMING_DISPLAY = 10;

type UpcomingTask = Pick<
  ProjectDashboardData["upcomingTasks"][number],
  "id" | "title" | "priority" | "dueDate" | "taskGroupName"
> & { completed?: boolean; assigneeId?: string | null; taskGroupId?: string };
type DueDateUrgency = "overdue" | "urgent" | "soon" | "normal";

function getDueDateUrgency(task: UpcomingTask): DueDateUrgency {
  const due = toCalendarDay(task.dueDate);
  if (!due || task.completed) return "normal";
  if (isOverdue(task)) return "overdue";
  const days = daysBetween(localToday(), due);
  if (days <= 3) return "urgent";
  if (days <= 7) return "soon";
  return "normal";
}

const urgencyTextClass: Record<DueDateUrgency, string> = {
  overdue: "text-status-error",
  urgent: "text-status-error",
  soon: "text-status-warning",
  normal: "text-fg-secondary",
};

export function UpcomingTasksSection({
  upcomingTasks,
  onTaskClick,
  projectId,
  workspaceSlug,
}: {
  upcomingTasks: UpcomingTask[];
  onTaskClick: (taskId: string) => void;
  projectId: string;
  workspaceSlug: string;
}) {
  const navigate = useNavigate();
  const displayTasks = upcomingTasks.slice(0, MAX_UPCOMING_DISPLAY);
  const hasMore = upcomingTasks.length > MAX_UPCOMING_DISPLAY;

  return (
    <Card>
      <Stack gap="r4">
        <Text variant="h6">Upcoming Deadlines</Text>
        {displayTasks.length === 0 ? (
          <EmptyState size="sm">
            <EmptyStateTitle>No upcoming deadlines</EmptyStateTitle>
            <EmptyStateDescription>
              No tasks with due dates in the next 30 days.
            </EmptyStateDescription>
          </EmptyState>
        ) : (
          <Stack gap="r6">
            {displayTasks.map((task) => {
              const urgency = getDueDateUrgency(task);
              return (
                <button
                  key={task.id}
                  type="button"
                  className="flex w-full items-center gap-r5 px-r4 py-r5 text-left hover:bg-surface-1 rounded-md transition-colors cursor-pointer"
                  onClick={() => onTaskClick(task.id)}
                >
                  <Badge
                    variant={getPriorityBadgeVariant(task.priority)}
                    className="shrink-0 capitalize"
                  >
                    {task.priority}
                  </Badge>
                  <Text variant="body-2" className="flex-1 truncate">
                    {task.title}
                  </Text>
                  <Badge variant="default" className="shrink-0">
                    {task.taskGroupName}
                  </Badge>
                  <Text variant="body-3" className={`shrink-0 ${urgencyTextClass[urgency]}`}>
                    {formatDueDate(task)}
                  </Text>
                </button>
              );
            })}
            {hasMore && (
              <button
                type="button"
                className="flex items-center gap-r6 px-r4 py-r5 text-sm font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer"
                onClick={() => void navigate(`/w/${workspaceSlug}/projects/${projectId}/board`)}
              >
                View all on Board
              </button>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
