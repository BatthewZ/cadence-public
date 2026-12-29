import { closestCenter, DndContext, DragOverlay } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { GripVertical } from "lucide-react";

import { Input } from "@/web/components/form/Input";
import { Row, Stack } from "@/web/components/layout";
import { TaskCheckbox } from "@/web/components/task/TaskCheckbox";
import { Text } from "@/web/components/ui/Text";
import type { useTaskSubtasks } from "@/web/hooks/use-task-subtasks";

import { leaveTextOnEscape } from "./leave-text-on-escape";
import { SortableSubtaskRow } from "./SortableSubtaskRow";

interface TaskSubtaskListProps {
  subtasks: ReturnType<typeof useTaskSubtasks>;
  canEdit: boolean;
}

export function TaskSubtaskList({ subtasks, canEdit }: TaskSubtaskListProps) {
  const { sortedSubtasks, activeSubtask } = subtasks;
  return (
    <Stack gap="r6">
      <DndContext
        sensors={subtasks.subtaskSensors}
        collisionDetection={closestCenter}
        onDragStart={subtasks.handleSubtaskDragStart}
        onDragEnd={(event) => void subtasks.handleSubtaskDragEnd(event)}
      >
        <SortableContext items={subtasks.subtaskIds} strategy={verticalListSortingStrategy}>
          {sortedSubtasks.map((subtask) => (
            <SortableSubtaskRow
              key={subtask.id}
              subtask={subtask}
              drafts={subtasks.drafts}
              onToggle={(s) => void subtasks.handleSubtaskToggle(s)}
              onDelete={(id) => void subtasks.handleDeleteSubtask(id)}
              onRename={(id, title) => void subtasks.handleRenameSubtask(id, title)}
              readOnly={!canEdit}
            />
          ))}
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {activeSubtask && (
            <Row gap="r5" align="center" className="px-r5 py-r6 rounded bg-surface-1 shadow-md">
              <GripVertical size={14} className="shrink-0 text-fg-muted" />
              <TaskCheckbox checked={activeSubtask.completed} onChange={() => {}} size="sm" />
              <Text variant="body-2" className="flex-1">
                {activeSubtask.title}
              </Text>
            </Row>
          )}
        </DragOverlay>
      </DndContext>

      {canEdit && (
        <Input
          value={subtasks.newSubtaskTitle}
          onChange={(e) => subtasks.setNewSubtaskTitle(e.target.value)}
          onKeyDown={(e) => {
            leaveTextOnEscape(e, subtasks.newSubtaskTitle);
            if (e.key !== "Enter") return;
            e.preventDefault();
            void subtasks.handleAddSubtask();
          }}
          enterKeyHint="done"
          aria-label="New subtask"
          placeholder="+ Add subtask"
          className="border-dashed border-border-default bg-transparent py-1.5 px-r5 text-body-3 rounded"
        />
      )}
    </Stack>
  );
}
