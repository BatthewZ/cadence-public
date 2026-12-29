import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Calendar,
  Flag,
  Trash2,
  Users,
  UserX,
} from "lucide-react";

import type { ProjectMember, Task, TaskGroup } from "@/shared/types/api";
import type { TaskPriority } from "@/shared/types/roles";
import { DateField } from "@/web/components/task/DateField";
import { Avatar } from "@/web/components/ui/Avatar";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import type { Assignee } from "@/web/lib/writes/tasks";
import { PRIORITY_DOT_CLASS, PRIORITY_OPTIONS } from "@/web/util/task-display";

interface TaskContextMenuItemsProps {
  task: Pick<Task, "priority" | "assigneeId" | "taskGroupId" | "dueDate"> &
    Partial<Pick<Task, "startDate">>;
  members: ProjectMember[];
  taskGroups: TaskGroup[];
  dotSize?: "sm" | "md";
  onPriorityChange: (priority: TaskPriority) => void;
  onAssigneeChange: (assignee: Assignee | null) => void;
  onMoveToGroup: (groupId: string) => void;
  onDueDateChange: (date: string | null) => void;
  onDeleteRequest: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  menuItemIndexStart?: number;
}

export function TaskContextMenuItems({
  task,
  members,
  taskGroups,
  dotSize = "md",
  onPriorityChange,
  onAssigneeChange,
  onMoveToGroup,
  onDueDateChange,
  onDeleteRequest,
  onMoveUp,
  onMoveDown,
  canMoveUp = true,
  canMoveDown = true,
  menuItemIndexStart = 0,
}: TaskContextMenuItemsProps) {
  const dot = dotSize === "sm" ? "size-2" : "size-2.5";
  let menuItemIndex = menuItemIndexStart;
  const showReorder = Boolean(onMoveUp || onMoveDown);
  const clearIndex = menuItemIndexStart + (showReorder ? 2 : 0);

  return (
    <>
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger icon={<Flag size={14} />}>Change priority</DropdownMenu.SubTrigger>
        <DropdownMenu.SubContent className="min-w-[10rem]">
          {PRIORITY_OPTIONS.map((opt, i) => (
            <DropdownMenu.SubItem
              key={opt.value}
              index={i}
              icon={
                <span
                  className={`${dot} rounded-full ${PRIORITY_DOT_CLASS[opt.value] ?? "bg-surface-3"}`}
                />
              }
              onSelect={() => onPriorityChange(opt.value)}
            >
              <span className={task.priority === opt.value ? "font-semibold" : ""}>
                {opt.label}
              </span>
            </DropdownMenu.SubItem>
          ))}
        </DropdownMenu.SubContent>
      </DropdownMenu.Sub>

      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger icon={<Users size={14} />}>Assign to</DropdownMenu.SubTrigger>
        <DropdownMenu.SubContent className="min-w-[10rem]">
          <DropdownMenu.SubItem
            index={0}
            icon={<UserX size={14} className="text-fg-muted" />}
            onSelect={() => onAssigneeChange(null)}
          >
            <span className={!task.assigneeId ? "font-semibold" : ""}>Unassigned</span>
          </DropdownMenu.SubItem>
          {members.map((member, i) => (
            <DropdownMenu.SubItem
              key={member.userId}
              index={i + 1}
              icon={
                <Avatar
                  size="xs"
                  name={member.user.name}
                  src={member.user.image}
                  className="!size-4"
                />
              }
              onSelect={() => onAssigneeChange(member.user)}
            >
              <span className={task.assigneeId === member.userId ? "font-semibold" : ""}>
                {member.user.name}
              </span>
            </DropdownMenu.SubItem>
          ))}
        </DropdownMenu.SubContent>
      </DropdownMenu.Sub>

      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger icon={<ArrowRightLeft size={14} />}>
          Move to
        </DropdownMenu.SubTrigger>
        <DropdownMenu.SubContent className="min-w-[10rem]">
          {taskGroups.map((group, i) => (
            <DropdownMenu.SubItem
              key={group.id}
              index={i}
              icon={
                group.isCompletionGroup ? (
                  <span className={`${dot} rounded-full bg-status-success`} />
                ) : group.color ? (
                  <span
                    className={`${dot} rounded-full`}
                    style={{ backgroundColor: group.color }}
                  />
                ) : (
                  <span className={`${dot} rounded-full bg-surface-3`} />
                )
              }
              onSelect={() => onMoveToGroup(group.id)}
            >
              <span className={task.taskGroupId === group.id ? "font-semibold" : ""}>
                {group.name}
              </span>
            </DropdownMenu.SubItem>
          ))}
        </DropdownMenu.SubContent>
      </DropdownMenu.Sub>

      {showReorder &&
        (() => {
          const moveUpIdx = menuItemIndex++;
          const moveDownIdx = menuItemIndex++;
          return (
            <>
              <DropdownMenu.Item
                index={moveUpIdx}
                icon={<ArrowUp size={14} />}
                disabled={!canMoveUp}
                onSelect={() => onMoveUp?.()}
              >
                Move up
              </DropdownMenu.Item>
              <DropdownMenu.Item
                index={moveDownIdx}
                icon={<ArrowDown size={14} />}
                disabled={!canMoveDown}
                onSelect={() => onMoveDown?.()}
              >
                Move down
              </DropdownMenu.Item>
            </>
          );
        })()}

      <DropdownMenu.Divider />

      <DropdownMenu.Label>Due date</DropdownMenu.Label>
      <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <DateField
          label="Due date"
          value={task.dueDate}
          min={task.startDate}
          onSave={onDueDateChange}
          className="text-body-3 py-1"
          fieldClassName="px-1.5 py-1"
          clearControl={
            task.dueDate && (
              <DropdownMenu.Item
                index={clearIndex}
                icon={<Calendar size={14} className="text-fg-muted" />}
              >
                Clear due date
              </DropdownMenu.Item>
            )
          }
        />
      </div>

      <DropdownMenu.Divider />

      <DropdownMenu.Item
        index={task.dueDate ? clearIndex + 1 : clearIndex}
        variant="danger"
        icon={<Trash2 size={14} />}
        onSelect={onDeleteRequest}
      >
        Delete task
      </DropdownMenu.Item>
    </>
  );
}
