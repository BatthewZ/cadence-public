import { Filter, X } from "lucide-react";

import type { TaskPriority } from "@/shared/types/roles";
import {
  DueDateFilter,
  type DueDateFilterValue,
} from "@/web/components/project/filters/DueDateFilter";
import { LabelFilter, type LabelFilterOption } from "@/web/components/project/filters/LabelFilter";
import { PriorityFilter } from "@/web/components/project/filters/PriorityFilter";
import { Text } from "@/web/components/ui/Text";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { FILTER_NONE } from "@/web/hooks/use-task-filters";
import type { WorkspaceLabel } from "@/web/hooks/use-workspace-labels";
import type { WorkspaceTaskGroup } from "@/web/hooks/use-workspace-task-groups";
import { getPriorityLabel } from "@/web/util/task-display";

import { ProjectFilter } from "./filters/ProjectFilter";
import { TaskGroupFilter } from "./filters/TaskGroupFilter";

export interface MyTasksFilterBarProps {
  projects: WorkspaceProject[];
  taskGroups: WorkspaceTaskGroup[];
  labels: WorkspaceLabel[];
  selectedProjectIds: string[];
  selectedTaskGroupIds: string[];
  selectedPriorities: TaskPriority[];
  dueDateFrom: string | null;
  dueDateTo: string | null;
  noDueDate: boolean;
  selectedLabelNames: string[];
  noLabel: boolean;
  onProjectsChange: (next: string[]) => void;
  onTaskGroupsChange: (next: string[]) => void;
  onPrioritiesChange: (next: TaskPriority[]) => void;
  onDueDateChange: (patch: Partial<DueDateFilterValue>) => void;
  onLabelsChange: (next: string[]) => void;
  onClearAll: () => void;
  projectsLoading?: boolean;
  taskGroupsLoading?: boolean;
}

export function MyTasksFilterBar({
  projects,
  taskGroups,
  labels,
  selectedProjectIds,
  selectedTaskGroupIds,
  selectedPriorities,
  dueDateFrom,
  dueDateTo,
  noDueDate,
  selectedLabelNames,
  noLabel,
  onProjectsChange,
  onTaskGroupsChange,
  onPrioritiesChange,
  onDueDateChange,
  onLabelsChange,
  onClearAll,
  projectsLoading,
  taskGroupsLoading,
}: MyTasksFilterBarProps) {
  const hasActiveFilters =
    selectedProjectIds.length > 0 ||
    selectedTaskGroupIds.length > 0 ||
    selectedPriorities.length > 0 ||
    Boolean(dueDateFrom || dueDateTo) ||
    noDueDate ||
    selectedLabelNames.length > 0 ||
    noLabel;
  const projectsSelected = selectedProjectIds.length > 0;

  const projectById = new Map(projects.map((p) => [p.id, p]));
  const groupById = new Map(taskGroups.map((g) => [g.id, g]));
  const labelByLowerName = new Map(labels.map((l) => [l.name.toLowerCase(), l]));

  const labelOptions: LabelFilterOption[] = labels.map((l) => ({
    id: l.name,
    name: l.name,
    color: l.color,
  }));
  const labelSelected = noLabel ? [...selectedLabelNames, FILTER_NONE] : selectedLabelNames;

  return (
    <div className="task-filter-bar">
      <div className="task-filter-bar__controls">
        <Filter size={14} className="text-fg-muted shrink-0" />
        <ProjectFilter
          projects={projects}
          selected={selectedProjectIds}
          onChange={onProjectsChange}
          loading={projectsLoading}
        />
        <TaskGroupFilter
          groups={taskGroups}
          selected={selectedTaskGroupIds}
          onChange={onTaskGroupsChange}
          projectsSelected={projectsSelected}
          loading={taskGroupsLoading}
        />
        <PriorityFilter selected={selectedPriorities} onChange={onPrioritiesChange} />
        <DueDateFilter
          from={dueDateFrom}
          to={dueDateTo}
          noDueDate={noDueDate}
          onChange={onDueDateChange}
        />
        <LabelFilter options={labelOptions} selected={labelSelected} onChange={onLabelsChange} />
        {hasActiveFilters && (
          <button type="button" className="task-filter-bar__clear" onClick={onClearAll}>
            Clear filters
          </button>
        )}
      </div>

      {hasActiveFilters && (
        <div className="task-filter-bar__chips">
          {selectedProjectIds.map((id) => {
            const p = projectById.get(id);
            return (
              <span key={`project-${id}`} className="task-filter-bar__chip">
                {p?.name ?? "Unknown project"}
                <button
                  type="button"
                  aria-label={`Remove project filter ${p?.name ?? id}`}
                  onClick={() => onProjectsChange(selectedProjectIds.filter((x) => x !== id))}
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
          {selectedTaskGroupIds.map((id) => {
            const g = groupById.get(id);
            return (
              <span key={`group-${id}`} className="task-filter-bar__chip">
                {g ? (
                  <>
                    <Text as="span" variant="body-3" color="muted" className="mr-1">
                      {g.projectName} /
                    </Text>
                    {g.name}
                  </>
                ) : (
                  "Unknown column"
                )}
                <button
                  type="button"
                  aria-label={`Remove column filter ${g?.name ?? id}`}
                  onClick={() => onTaskGroupsChange(selectedTaskGroupIds.filter((x) => x !== id))}
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
          {selectedPriorities.map((priority) => (
            <span key={`priority-${priority}`} className="task-filter-bar__chip">
              {getPriorityLabel(priority)}
              <button
                type="button"
                aria-label={`Remove priority filter ${priority}`}
                onClick={() => onPrioritiesChange(selectedPriorities.filter((p) => p !== priority))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {(dueDateFrom || dueDateTo) && (
            <span className="task-filter-bar__chip">
              {dueDateFrom && dueDateTo
                ? `${dueDateFrom} — ${dueDateTo}`
                : dueDateFrom
                  ? `From ${dueDateFrom}`
                  : `Until ${dueDateTo}`}
              <button
                type="button"
                aria-label="Remove due date filter"
                onClick={() => onDueDateChange({ from: null, to: null })}
              >
                <X size={12} />
              </button>
            </span>
          )}
          {noDueDate && (
            <span className="task-filter-bar__chip">
              No due date
              <button
                type="button"
                aria-label="Remove no due date filter"
                onClick={() => onDueDateChange({ noDueDate: false })}
              >
                <X size={12} />
              </button>
            </span>
          )}
          {noLabel && (
            <span className="task-filter-bar__chip">
              No label
              <button
                type="button"
                aria-label="Remove no label filter"
                onClick={() => onLabelsChange(selectedLabelNames)}
              >
                <X size={12} />
              </button>
            </span>
          )}
          {selectedLabelNames.map((name) => {
            const lbl = labelByLowerName.get(name.toLowerCase());
            return (
              <span key={`label-${name}`} className="task-filter-bar__chip">
                {lbl && (
                  <span
                    className="inline-block size-2 rounded-full"
                    style={{ backgroundColor: lbl.color }}
                  />
                )}
                {name}
                <button
                  type="button"
                  aria-label={`Remove label filter ${name}`}
                  onClick={() =>
                    onLabelsChange(
                      noLabel
                        ? [...selectedLabelNames.filter((n) => n !== name), FILTER_NONE]
                        : selectedLabelNames.filter((n) => n !== name)
                    )
                  }
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
