import { useId } from "react";

import type { Task, TaskGroup } from "@/shared/types/api";
import { Input } from "@/web/components/form/Input";
import { Stack } from "@/web/components/layout";
import { TaskLabelPicker } from "@/web/components/project/TaskLabelPicker";
import { DateField } from "@/web/components/task/DateField";
import { Text } from "@/web/components/ui/Text";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import type { Assignee, TaskEdit } from "@/web/lib/writes/tasks";
import { cn } from "@/web/util/style/style";

import { FieldProblem } from "./FieldProblem";
import {
  AssigneePicker,
  AssigneePickerReadOnly,
  GroupPicker,
  GroupPickerReadOnly,
  PriorityPicker,
  PriorityPickerReadOnly,
} from "./PropertyEditors";
import { PropertyRow } from "./PropertyRow";
import { RecurrencePicker, RecurrencePickerReadOnly } from "./RecurrencePicker";
import type { DraftSlot, FieldDraft } from "./use-field-draft";

const INLINE_INPUT =
  "h-8 border-transparent bg-transparent hover:bg-surface-1 focus:bg-surface-0 disabled:bg-transparent px-r5 text-body-3 rounded";

export type TaskGroupsState = TaskGroup[] | "loading" | "offline" | "failed";

const MISSING_GROUPS = {
  loading: "Loading…",
  offline: "Not available offline",
  failed: "Couldn’t be loaded",
} as const;

export interface TaskDetailPropertiesProps {
  task: Pick<
    Task,
    | "id"
    | "title"
    | "projectId"
    | "taskGroupId"
    | "priority"
    | "assigneeId"
    | "startDate"
    | "dueDate"
    | "recurrenceRule"
    | "labels"
  >;
  taskGroups: TaskGroupsState;
  members: WorkspaceMember[];
  canEdit: boolean;
  cost: FieldDraft;
  dates: Record<"start" | "due" | "repeatEnd", DraftSlot>;
  onPatch: (fields: TaskEdit) => void;
  onAssign: (assignee: Assignee | null) => void;
  onMove: (taskGroupId: string) => void;
}

export function TaskDetailProperties({
  task,
  taskGroups,
  members,
  canEdit,
  cost,
  dates,
  onPatch,
  onAssign,
  onMove,
}: TaskDetailPropertiesProps) {
  const costProblemId = useId();
  return (
    <Stack gap="r6">
      <PropertyRow label="Group">
        <GroupValue
          value={task.taskGroupId}
          taskGroups={taskGroups}
          canEdit={canEdit}
          onMove={onMove}
        />
      </PropertyRow>

      <PropertyRow label="Priority">
        {canEdit ? (
          <PriorityPicker value={task.priority} onSelect={(priority) => onPatch({ priority })} />
        ) : (
          <PriorityPickerReadOnly value={task.priority} />
        )}
      </PropertyRow>

      <PropertyRow label="Assigned to">
        {canEdit ? (
          <AssigneePicker
            value={task.assigneeId ?? null}
            members={members}
            onSelect={(userId) =>
              onAssign(members.find((member) => member.userId === userId)?.user ?? null)
            }
          />
        ) : (
          <AssigneePickerReadOnly value={task.assigneeId ?? null} members={members} />
        )}
      </PropertyRow>

      <PropertyRow label="Start date">
        <DateField
          label="Start date"
          value={task.startDate}
          kept={dates.start}
          max={task.dueDate}
          disabled={!canEdit}
          clearable
          onSave={(startDate) => onPatch({ startDate })}
          className={INLINE_INPUT}
        />
      </PropertyRow>

      <PropertyRow label="Due date">
        <DateField
          label="Due date"
          value={task.dueDate}
          kept={dates.due}
          min={task.startDate}
          disabled={!canEdit}
          clearable
          onSave={(dueDate) => onPatch({ dueDate })}
          className={INLINE_INPUT}
        />
      </PropertyRow>

      <PropertyRow label="Repeat">
        {canEdit ? (
          <RecurrencePicker
            value={task.recurrenceRule ?? null}
            keptEndDate={dates.repeatEnd}
            onSelect={(recurrenceRule) => onPatch({ recurrenceRule })}
          />
        ) : (
          <RecurrencePickerReadOnly value={task.recurrenceRule ?? null} />
        )}
      </PropertyRow>

      <PropertyRow label="Cost">
        <div className="relative">
          <span className="absolute left-r5 top-1/2 -translate-y-1/2 text-body-3 text-fg-muted pointer-events-none">
            $
          </span>
          <Input
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            aria-label="Cost"
            aria-invalid={cost.problem !== null}
            aria-describedby={cost.problem ? costProblemId : undefined}
            value={cost.value}
            disabled={!canEdit}
            onChange={(e) => cost.change(e.target.value)}
            onFocus={cost.start}
            onBlur={cost.save}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key !== "Escape" || !cost.isChanged) return;
              e.preventDefault();
              cost.cancel();
            }}
            className={cn(INLINE_INPUT, "pl-6")}
          />
        </div>
        {cost.problem && <FieldProblem id={costProblemId}>{cost.problem}</FieldProblem>}
      </PropertyRow>

      <PropertyRow label="Labels">
        <div className="flex min-h-8 items-center">
          <TaskLabelPicker task={task} readOnly={!canEdit} />
        </div>
      </PropertyRow>
    </Stack>
  );
}

function GroupValue({
  value,
  taskGroups,
  canEdit,
  onMove,
}: Pick<TaskDetailPropertiesProps, "taskGroups" | "canEdit" | "onMove"> & { value: string }) {
  if (typeof taskGroups === "string") {
    return (
      <Text variant="body-3" color="muted" className="px-2 leading-8">
        {MISSING_GROUPS[taskGroups]}
      </Text>
    );
  }
  if (!canEdit) return <GroupPickerReadOnly value={value} taskGroups={taskGroups} />;
  return <GroupPicker value={value} taskGroups={taskGroups} onSelect={onMove} />;
}
