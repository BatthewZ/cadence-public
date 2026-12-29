import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Calendar,
  Check,
  CheckSquare,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Repeat,
} from "lucide-react";
import { type CSSProperties, type MouseEvent, type SyntheticEvent } from "react";
import { useSearchParams } from "react-router-dom";

import type { Task } from "@/shared/types/api";
import { LabelChip } from "@/web/components/project/LabelChip";
import { TaskCheckbox } from "@/web/components/task/TaskCheckbox";
import { TaskContextMenuItems } from "@/web/components/task/TaskContextMenuItems";
import { Avatar } from "@/web/components/ui/Avatar";
import { Card } from "@/web/components/ui/Card";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import { IconButton } from "@/web/components/ui/IconButton";
import { IconDisplay } from "@/web/components/ui/IconDisplay";
import { Text } from "@/web/components/ui/Text";
import { useProject } from "@/web/contexts/ProjectContext";
import { useTaskActions } from "@/web/hooks/use-task-actions";
import { useTaskFilterControls } from "@/web/hooks/use-task-filters";
import { toggleArrayValue } from "@/web/util/array";
import { formatDay, isDueToday, isOverdue } from "@/web/util/date";
import {
  PRIORITY_BADGE_VARIANT,
  PRIORITY_BORDER_CLASS,
  PRIORITY_DOT_CLASS,
  PRIORITY_TEXT_CLASS,
} from "@/web/util/task-display";

import { taskIdStr } from "./dnd-helpers";

// Without this, pressing a chip starts dragging the card.
function stopPropagation(e: SyntheticEvent) {
  e.stopPropagation();
}

const stopDragActivation = {
  onPointerDown: stopPropagation,
  onMouseDown: stopPropagation,
  onTouchStart: stopPropagation,
};

export function SortableTaskCard({
  task,
  overlay,
  selected,
  onToggleSelect,
  onMoveUp,
  onMoveDown,
  canMoveUp,
  canMoveDown,
  canEditTasks = true,
}: {
  task: Task;
  overlay?: boolean;
  selected?: boolean;
  onToggleSelect?: (taskId: string, e: MouseEvent) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  canEditTasks?: boolean;
}) {
  const [, setSearchParams] = useSearchParams();
  const { project, members, taskGroups } = useProject();
  const {
    handlePriorityChange,
    handleAssigneeChange,
    handleCompleteChange,
    handleMoveToGroup,
    handleDueDateChange,
    handleDeleteConfirm,
    deleting,
    showDeleteDialog,
    setShowDeleteDialog,
  } = useTaskActions({ task, workspaceId: project.workspaceId });

  const { filters, setFilter } = useTaskFilterControls();

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: taskIdStr(task.id),
    data: { type: "task", task },
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const badgeVariant = PRIORITY_BADGE_VARIANT[task.priority];

  const overdue = isOverdue(task);
  const dueToday = !task.completed && isDueToday(task.dueDate);
  const dueDateColor = overdue
    ? "text-status-error"
    : dueToday
      ? "text-status-warning"
      : "text-fg-secondary";

  const formattedDue = formatDay(task.dueDate, { month: "short", day: "numeric" });

  const isSelected = selected && canEditTasks;

  const handleClick = (e: MouseEvent) => {
    if (isDragging) return;
    if (canEditTasks && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onToggleSelect?.(task.id, e);
      return;
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("task", task.id);
      return next;
    });
  };

  const handlePriorityFilterClick = (e: MouseEvent) => {
    e.stopPropagation();
    setFilter("priorities", toggleArrayValue(filters.priorities, task.priority));
  };

  const handleAssigneeFilterClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (!task.assigneeId) return;
    setFilter("assigneeIds", toggleArrayValue(filters.assigneeIds, task.assigneeId));
  };

  const handleLabelFilterClick = (e: MouseEvent, labelId: string) => {
    e.stopPropagation();
    setFilter("labelIds", toggleArrayValue(filters.labelIds, labelId));
  };

  return (
    <>
      <div
        ref={overlay ? undefined : setNodeRef}
        style={overlay ? undefined : style}
        {...(overlay ? {} : attributes)}
        {...(overlay ? {} : listeners)}
      >
        <Card
          padding="r5"
          shadow="sm"
          className={`group relative ${
            canEditTasks ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
          } hover:shadow-md transition-shadow duration-200 ${
            PRIORITY_BORDER_CLASS[task.priority] ?? ""
          } ${overlay ? "shadow-lg rotate-2" : ""} ${task.completed ? "opacity-60" : ""} ${
            isSelected ? "ring-2 ring-accent border-accent" : ""
          }`}
          onClick={handleClick}
        >
          {isSelected && (
            <div className="absolute top-1 left-1 z-10 size-5 rounded-full bg-accent flex items-center justify-center">
              <Check size={12} className="text-fg-on-accent" />
            </div>
          )}
          {!overlay && canEditTasks && (
            <div
              className="absolute top-1 right-1 hover-reveal z-10"
              onClick={(e) => e.stopPropagation()}
              {...stopDragActivation}
            >
              <DropdownMenu placement="bottom-end">
                <DropdownMenu.Trigger asChild>
                  <IconButton
                    aria-label="Task actions"
                    className="size-6 shrink-0 p-1 bg-surface-1/80 hover:bg-surface-2 backdrop-blur-sm"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MoreHorizontal size={14} />
                  </IconButton>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content className="min-w-[11.25rem]">
                  <TaskContextMenuItems
                    task={task}
                    members={members}
                    taskGroups={taskGroups}
                    onPriorityChange={(p) => void handlePriorityChange(p)}
                    onAssigneeChange={(assignee) => void handleAssigneeChange(assignee)}
                    onMoveToGroup={(id) => void handleMoveToGroup(id)}
                    onDueDateChange={(d) => void handleDueDateChange(d)}
                    onDeleteRequest={() => setShowDeleteDialog(true)}
                    onMoveUp={onMoveUp}
                    onMoveDown={onMoveDown}
                    canMoveUp={canMoveUp}
                    canMoveDown={canMoveDown}
                  />
                </DropdownMenu.Content>
              </DropdownMenu>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="flex items-start gap-1.5 text-body-2 leading-snug">
              <div
                className="shrink-0 h-[1lh] flex items-center"
                onClick={(e) => e.stopPropagation()}
                {...stopDragActivation}
              >
                <TaskCheckbox
                  size="sm"
                  checked={task.completed}
                  disabled={!canEditTasks}
                  onChange={(checked) => void handleCompleteChange(checked)}
                  aria-label={`Mark "${task.title}" as ${task.completed ? "incomplete" : "complete"}`}
                />
              </div>
              {task.icon && (
                <IconDisplay name={task.icon} size={14} className="h-[1lh] text-fg-muted" />
              )}
              <Text
                variant="body-2"
                weight="semibold"
                className={`line-clamp-2 leading-snug ${task.completed ? "line-through text-fg-muted" : ""}`}
              >
                {task.title}
              </Text>
            </div>
            {(badgeVariant ||
              formattedDue ||
              task.recurrenceRule ||
              (task.subtaskCount ?? 0) > 0 ||
              (task.commentCount ?? 0) > 0 ||
              (task.attachmentCount ?? 0) > 0 ||
              (task.labels?.length ?? 0) > 0 ||
              task.assigneeName) && (
              <div className="flex items-center gap-2 flex-wrap ml-[1.625rem]">
                {badgeVariant &&
                  !task.completed &&
                  (overlay ? (
                    <span
                      className={`inline-flex items-center gap-1 ${PRIORITY_TEXT_CLASS[task.priority] ?? ""}`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${PRIORITY_DOT_CLASS[task.priority] ?? ""}`}
                      />
                      <span className="text-body-3 leading-none capitalize">{task.priority}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Filter by priority: ${task.priority.charAt(0).toUpperCase()}${task.priority.slice(1)}`}
                      className={`inline-flex items-center gap-1 cursor-pointer rounded transition-shadow hover:ring-1 hover:ring-accent/50 ${PRIORITY_TEXT_CLASS[task.priority] ?? ""}`}
                      onClick={handlePriorityFilterClick}
                      {...stopDragActivation}
                    >
                      <span
                        className={`size-1.5 rounded-full ${PRIORITY_DOT_CLASS[task.priority] ?? ""}`}
                      />
                      <span className="text-body-3 leading-none capitalize">{task.priority}</span>
                    </button>
                  ))}
                {formattedDue && (
                  <span className={`inline-flex items-center gap-1 leading-none ${dueDateColor}`}>
                    <Calendar size={12} className="shrink-0" />
                    <span className={`text-body-3 leading-none ${dueDateColor}`}>
                      {formattedDue}
                    </span>
                  </span>
                )}
                {task.recurrenceRule && (
                  <span className="inline-flex items-center gap-1 text-fg-muted leading-none">
                    <Repeat size={12} />
                  </span>
                )}
                {(task.subtaskCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 text-fg-muted leading-none">
                    <CheckSquare size={12} />
                    <span className="text-body-3 leading-none">
                      {task.subtaskCompletedCount ?? 0}/{task.subtaskCount}
                    </span>
                  </span>
                )}
                {(task.commentCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 text-fg-muted leading-none">
                    <MessageSquare size={12} />
                    <span className="text-body-3 leading-none">{task.commentCount}</span>
                  </span>
                )}
                {(task.attachmentCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 text-fg-muted leading-none">
                    <Paperclip size={12} />
                    <span className="text-body-3 leading-none">{task.attachmentCount}</span>
                  </span>
                )}
                {(task.labels?.length ?? 0) > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {task.labels!.map((lbl) => (
                      <LabelChip
                        key={lbl.id}
                        label={lbl}
                        size="sm"
                        onClick={overlay ? undefined : (e) => handleLabelFilterClick(e, lbl.id)}
                        {...(overlay ? {} : stopDragActivation)}
                      />
                    ))}
                  </div>
                )}
                {task.assigneeName &&
                  (overlay || !task.assigneeId ? (
                    <Avatar
                      size="xs"
                      name={task.assigneeName}
                      src={task.assigneeAvatarUrl}
                      className="ml-auto"
                    />
                  ) : (
                    <button
                      type="button"
                      aria-label={`Filter by assignee: ${task.assigneeName}`}
                      className="ml-auto inline-flex rounded-full cursor-pointer transition-shadow hover:ring-2 hover:ring-accent/50"
                      onClick={handleAssigneeFilterClick}
                      {...stopDragActivation}
                    >
                      <Avatar size="xs" name={task.assigneeName} src={task.assigneeAvatarUrl} />
                    </button>
                  ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={() => void handleDeleteConfirm()}
        title="Delete task"
        confirming={deleting}
      >
        Are you sure you want to delete &ldquo;{task.title}&rdquo;? This action cannot be undone.
      </ConfirmDialog>
    </>
  );
}

export function TaskCardOverlay({ task }: { task: Task }) {
  return <SortableTaskCard task={task} overlay />;
}
