import { CalendarOff, Tag, UserX } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

import { Row, Stack } from "@/web/components/layout";
import { BulkActionBar } from "@/web/components/task/bulk-actions/BulkActionBar";
import {
  Accordion,
  Avatar,
  Badge,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Spinner,
  Text,
} from "@/web/components/ui";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useProject } from "@/web/contexts/ProjectContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useMultiSelect } from "@/web/hooks/use-multi-select";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { useTaskFilters } from "@/web/hooks/use-task-filters";
import { getPriorityBadgeVariant } from "@/web/util/task-display";

import { GroupByDropdown } from "./components/GroupByDropdown";
import type { GroupingMode } from "./components/grouping";
import { getDefaultOpenKeys, groupTimelineTasks, parseGroupingMode } from "./components/grouping";
import { TimelineTaskRow } from "./components/TimelineTaskRow";

export default function ProjectTimeline() {
  const { project, tasks, members, taskGroups, tasksError, refetchTasks } = useProject();
  useDocumentTitle(project ? `${project.name} — Timeline` : "Timeline");
  const { filteredTasks, filters } = useTaskFilters(tasks);
  const { canEditTasks } = useProjectPermissions(project?.id);
  const [searchParams, setSearchParams] = useSearchParams();

  const groupBy = parseGroupingMode(searchParams.get("groupBy"));

  const handleGroupByChange = useCallback(
    (mode: GroupingMode) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (mode === "dueDate") {
            next.delete("groupBy");
          } else {
            next.set("groupBy", mode);
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const { selectedIds, handleToggleSelect, handleClearSelection } = useMultiSelect();

  const excludeCompleted = filters.completed === null;
  const groups = useMemo(() => {
    const timelineTasks = filteredTasks.filter((t) => !excludeCompleted || !t.completed);

    return groupTimelineTasks(groupBy, timelineTasks, taskGroups, members);
  }, [filteredTasks, excludeCompleted, groupBy, taskGroups, members]);

  const defaultOpen = useMemo(() => getDefaultOpenKeys(groupBy, groups), [groupBy, groups]);

  if (!project) {
    return (
      <Row justify="center" className="py-r1">
        <Spinner />
      </Row>
    );
  }

  if (tasksError) {
    return <QueryErrorRetry message="Failed to load timeline data." onRetry={refetchTasks} />;
  }

  return (
    <Stack gap="r3">
      <Row justify="between" align="center">
        <Text variant="h4">Timeline</Text>
        <GroupByDropdown value={groupBy} onChange={handleGroupByChange} />
      </Row>

      {groups.length === 0 ? (
        <EmptyState size="md">
          <EmptyStateTitle>No tasks</EmptyStateTitle>
          <EmptyStateDescription>Create tasks to see them on the timeline</EmptyStateDescription>
        </EmptyState>
      ) : (
        <Accordion key={groupBy} mode="multiple" defaultValue={defaultOpen}>
          {groups.map((group) => {
            const isUnscheduled = group.meta?.icon === "unscheduled";
            const isOverdue = group.meta?.icon === "overdue";
            const isUnlabeled = group.meta?.icon === "unlabeled";
            return (
              <Accordion.Item key={group.key} value={group.key}>
                <Accordion.Trigger
                  className={isUnscheduled || isUnlabeled ? "text-fg-muted" : undefined}
                >
                  <Row gap="r5" align="center">
                    {isUnscheduled && <CalendarOff size={14} className="text-fg-muted shrink-0" />}
                    {group.meta?.color && (
                      <span
                        className="size-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: group.meta.color }}
                      />
                    )}
                    {group.meta?.avatarName && (
                      <Avatar name={group.meta.avatarName} src={group.meta.avatarUrl} size="xs" />
                    )}
                    {group.meta?.icon === "unassigned" && (
                      <UserX size={14} className="text-fg-muted shrink-0" />
                    )}
                    {isUnlabeled && <Tag size={14} className="text-fg-muted shrink-0" />}

                    {group.meta?.priority ? (
                      <Badge variant={getPriorityBadgeVariant(group.meta.priority)}>
                        {group.label}
                      </Badge>
                    ) : (
                      <span>{group.label}</span>
                    )}

                    <Badge variant={isOverdue ? "error" : "default"}>{group.tasks.length}</Badge>
                  </Row>
                </Accordion.Trigger>
                <Accordion.Content>
                  <Stack gap="r6">
                    {group.tasks.map((task) => (
                      <TimelineTaskRow
                        key={task.id}
                        task={task}
                        selected={selectedIds.has(task.id)}
                        onToggleSelect={handleToggleSelect}
                        canEditTasks={canEditTasks}
                      />
                    ))}
                  </Stack>
                </Accordion.Content>
              </Accordion.Item>
            );
          })}
        </Accordion>
      )}

      <BulkActionBar selectedIds={selectedIds} onClearSelection={handleClearSelection} />
    </Stack>
  );
}
