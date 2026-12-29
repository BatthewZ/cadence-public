import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { useCallback, useMemo, useState } from "react";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import type { Task } from "@/shared/types/api";
import { BulkActionBar } from "@/web/components/task/bulk-actions/BulkActionBar";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useProject } from "@/web/contexts/ProjectContext";
import { useDndSensors } from "@/web/hooks/use-dnd-sensors";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useMultiSelect } from "@/web/hooks/use-multi-select";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { useTaskFilters } from "@/web/hooks/use-task-filters";
import { reorderTaskGroup } from "@/web/lib/writes/task-groups";
import { moveTask } from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";

import { AddGroupColumn } from "./components/AddGroupColumn";
import { ColumnOverlay, SortableColumn } from "./components/BoardColumn";
import { BoardSkeletonColumns } from "./components/BoardSkeleton";
import {
  type ActiveItem,
  columnTaskLimit,
  groupIdStr,
  parseId,
  sortByPosition,
} from "./components/dnd-helpers";
import { TaskCardOverlay } from "./components/TaskCard";

export { COLUMN_TASK_LIMIT, COMPLETION_COLUMN_TASK_LIMIT } from "./components/dnd-helpers";

interface CarriedTask {
  saved: Task;
  shown: Task;
}

export default function ProjectBoard() {
  const {
    project,
    taskGroups,
    tasks: savedTasks,
    tasksError,
    taskGroupsError,
    refetchTasks,
    refetchTaskGroups,
  } = useProject();
  useDocumentTitle(`${project.name} — Board`);
  const { canEditTasks, canEditColumns } = useProjectPermissions(project.id);
  const [carried, setCarried] = useState<CarriedTask | null>(null);
  const tasks = useMemo(
    () => savedTasks.map((task) => (carried?.saved === task ? carried.shown : task)),
    [savedTasks, carried]
  );
  const { filteredTasks, hasActiveFilters, clearFilters } = useTaskFilters(tasks);
  const move = useWrite(moveTask);
  const reorderColumn = useWrite(reorderTaskGroup);

  const [activeItem, setActiveItem] = useState<ActiveItem | null>(null);

  const { selectedIds, handleToggleSelect, handleClearSelection } = useMultiSelect();

  const sortedGroups = useMemo(() => sortByPosition(taskGroups), [taskGroups]);
  const groupIds = useMemo(() => sortedGroups.map((g) => groupIdStr(g.id)), [sortedGroups]);

  const tasksByGroup = useMemo(() => {
    const map: Record<string, Task[]> = {};
    for (const g of sortedGroups) {
      map[g.id] = [];
    }
    for (const t of filteredTasks) {
      if (map[t.taskGroupId]) {
        map[t.taskGroupId].push(t);
      }
    }
    return map;
  }, [filteredTasks, sortedGroups]);

  const sensors = useDndSensors({ keyboard: true, enabled: canEditTasks });

  const findGroupForTask = useCallback(
    (id: string): string | null => {
      const parsed = parseId(id);
      if (parsed.type === "group") return parsed.id;
      const task = tasks.find((t) => t.id === parsed.id);
      return task?.taskGroupId ?? null;
    },
    [tasks]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const { active } = event;
      const parsed = parseId(active.id as string);

      if (parsed.type === "group") {
        const group = taskGroups.find((g) => g.id === parsed.id);
        if (group) setActiveItem({ type: "group", group });
      } else {
        const task = tasks.find((t) => t.id === parsed.id);
        if (task) setActiveItem({ type: "task", task });
      }
    },
    [taskGroups, tasks]
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const { active, over } = event;
      if (!over) return;

      const activeId = active.id as string;
      const overId = over.id as string;

      const activeParsed = parseId(activeId);

      if (activeParsed.type !== "task") return;

      const activeGroupId = findGroupForTask(activeId);
      const overGroupId = findGroupForTask(overId);

      if (!activeGroupId || !overGroupId || activeGroupId === overGroupId) return;

      const saved = savedTasks.find((t) => t.id === activeParsed.id);
      if (saved) setCarried({ saved, shown: { ...saved, taskGroupId: overGroupId } });
    },
    [findGroupForTask, savedTasks]
  );

  const handleDragCancel = useCallback(() => {
    setActiveItem(null);
    setCarried(null);
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const { active, over } = event;
      handleDragCancel();
      if (!over) return;

      const activeParsed = parseId(active.id as string);
      const overParsed = parseId(over.id as string);
      const saved = savedTasks.find((t) => t.id === activeParsed.id);
      const task = tasks.find((t) => t.id === activeParsed.id);
      if (active.id === over.id && task?.taskGroupId === saved?.taskGroupId) return;

      if (activeParsed.type === "group" && overParsed.type === "group") {
        const oldIndex = sortedGroups.findIndex((g) => g.id === activeParsed.id);
        const newIndex = sortedGroups.findIndex((g) => g.id === overParsed.id);

        if (oldIndex === -1 || newIndex === -1) return;

        const reordered = arrayMove(sortedGroups, oldIndex, newIndex);

        const above = newIndex > 0 ? reordered[newIndex - 1] : null;
        const below = newIndex < reordered.length - 1 ? reordered[newIndex + 1] : null;
        const newPosition = generateKeyBetween(above?.position ?? null, below?.position ?? null);

        await reorderColumn({
          group: sortedGroups[oldIndex],
          position: newPosition,
          workspaceId: project.workspaceId,
        });
        return;
      }

      if (activeParsed.type === "task") {
        if (!task || !saved) return;

        let targetGroupId: string;
        if (overParsed.type === "group") {
          targetGroupId = overParsed.id;
        } else {
          const overTask = tasks.find((t) => t.id === overParsed.id);
          targetGroupId = overTask?.taskGroupId ?? task.taskGroupId;
        }

        const groupTasks = sortByPosition(
          tasks.filter((t) => t.taskGroupId === targetGroupId && t.id !== activeParsed.id)
        );

        let dropIndex: number;
        if (overParsed.type === "group") {
          const isCompletionTarget = sortedGroups.find(
            (g) => g.id === targetGroupId
          )?.isCompletionGroup;
          dropIndex = isCompletionTarget ? 0 : groupTasks.length;
        } else {
          const overIndex = groupTasks.findIndex((t) => t.id === overParsed.id);
          if (overIndex === -1) {
            dropIndex = groupTasks.length;
          } else {
            const sameGroup = task.taskGroupId === targetGroupId;
            const wasAbove = sameGroup && task.position < (groupTasks[overIndex]?.position ?? "");
            dropIndex = wasAbove ? overIndex + 1 : overIndex;
          }
        }

        const above = dropIndex > 0 ? groupTasks[dropIndex - 1] : null;
        const below = dropIndex < groupTasks.length ? groupTasks[dropIndex] : null;
        const newPosition = generateKeyBetween(above?.position ?? null, below?.position ?? null);

        setCarried({
          saved,
          shown: { ...saved, taskGroupId: targetGroupId, position: newPosition },
        });
        await move({
          task: saved,
          workspaceId: project.workspaceId,
          taskGroupId: targetGroupId,
          position: newPosition,
        });
      }
    },
    [sortedGroups, tasks, savedTasks, move, reorderColumn, handleDragCancel, project.workspaceId]
  );

  const renderOverlay = () => {
    if (!activeItem) return null;
    if (activeItem.type === "task") {
      return <TaskCardOverlay task={activeItem.task} />;
    }
    const allGroupTasks = tasksByGroup[activeItem.group.id] ?? [];
    const cappedTasks = sortByPosition(allGroupTasks).slice(0, columnTaskLimit(activeItem.group));
    return <ColumnOverlay group={activeItem.group} tasks={cappedTasks} />;
  };

  if (tasksError || taskGroupsError) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center p-3 sm:p-4">
        <QueryErrorRetry
          message="Failed to load board data."
          onRetry={() => {
            if (taskGroupsError) refetchTaskGroups();
            if (tasksError) refetchTasks();
          }}
        />
      </div>
    );
  }

  if (taskGroups.length === 0 && tasks.length === 0 && !sortedGroups.length) {
    return (
      <div className="flex h-full min-h-0 overflow-x-auto gap-3 p-3 sm:gap-5 sm:p-4">
        <BoardSkeletonColumns />
        {canEditColumns && <AddGroupColumn />}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 overflow-x-auto gap-3 p-3 sm:gap-5 sm:p-4">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={(event) => {
          void handleDragEnd(event);
        }}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={groupIds} strategy={horizontalListSortingStrategy}>
          {sortedGroups.map((group) => (
            <SortableColumn
              key={group.id}
              group={group}
              tasks={tasksByGroup[group.id] ?? []}
              canEditTasks={canEditTasks}
              canEditColumns={canEditColumns}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={clearFilters}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
            />
          ))}
        </SortableContext>
        <DragOverlay dropAnimation={null}>{activeItem && renderOverlay()}</DragOverlay>
      </DndContext>
      {canEditColumns && <AddGroupColumn />}
      <BulkActionBar selectedIds={selectedIds} onClearSelection={handleClearSelection} />
    </div>
  );
}
