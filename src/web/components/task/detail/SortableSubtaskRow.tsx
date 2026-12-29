import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { useId } from "react";

import type { Subtask } from "@/shared/types/api";
import { Row } from "@/web/components/layout";
import { TaskCheckbox } from "@/web/components/task/TaskCheckbox";
import { HoldToDeleteButton } from "@/web/components/ui/HoldToDeleteButton";
import { Text } from "@/web/components/ui/Text";
import { problemWithTitle } from "@/web/lib/writes/text-limits";

import { DiscardedEdit } from "./DiscardedEdit";
import { FieldProblem } from "./FieldProblem";
import type { TaskDraftsState } from "./task-drafts";
import { keptDraft, useRestorableDraft } from "./use-field-draft";

export function SortableSubtaskRow({
  subtask,
  drafts,
  onToggle,
  onDelete,
  onRename,
  readOnly,
}: {
  subtask: Subtask;
  drafts: TaskDraftsState;
  onToggle: (subtask: Subtask) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  readOnly?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: subtask.id,
  });

  const name = useRestorableDraft({
    slot: keptDraft(drafts, `subtask/${subtask.id}`),
    stored: subtask.title,
    problemWith: problemWithTitle,
    commit: (value) => {
      const trimmed = value.trim();
      if (trimmed && trimmed !== subtask.title) onRename(subtask.id, trimmed);
    },
  });

  const problemId = useId();

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <Row
      ref={setNodeRef}
      style={style}
      gap="r5"
      align="center"
      className={`group px-r5 py-r6 -mx-r5 rounded hover:bg-surface-1 duration-fast ${
        isDragging ? "opacity-50 bg-surface-1 z-10 relative" : ""
      }`}
    >
      {!readOnly && (
        <button
          type="button"
          className="shrink-0 cursor-grab text-fg-muted opacity-0 group-hover:opacity-100 transition-opacity active:cursor-grabbing touch-none"
          aria-label="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical size={14} />
        </button>
      )}
      <TaskCheckbox
        checked={subtask.completed}
        onChange={() => onToggle(subtask)}
        size="sm"
        disabled={readOnly}
      />
      {name.isOpen ? (
        <div className="flex-1 min-w-0">
          <input
            aria-label="Subtask title"
            aria-invalid={name.problem !== null}
            aria-describedby={name.problem ? problemId : undefined}
            value={name.value}
            onChange={(e) => name.change(e.target.value)}
            onBlur={name.save}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                e.preventDefault();
                name.cancel();
              }
            }}
            className="w-full bg-transparent border-b border-border-strong text-body-2 outline-none py-0"
            autoFocus
          />
          {name.problem && <FieldProblem id={problemId}>{name.problem}</FieldProblem>}
        </div>
      ) : (
        <Text
          variant="body-2"
          className={`flex-1 cursor-text ${
            subtask.completed
              ? "line-through text-fg-muted transition-all duration-fast"
              : "transition-all duration-fast"
          }`}
          onDoubleClick={readOnly ? undefined : name.start}
        >
          {subtask.title}
        </Text>
      )}
      {name.canRestore && !readOnly && <DiscardedEdit onRestore={name.restore} />}
      {!readOnly && (
        <HoldToDeleteButton
          onDelete={() => onDelete(subtask.id)}
          label={`Hold to delete subtask "${subtask.title}"`}
        />
      )}
    </Row>
  );
}
