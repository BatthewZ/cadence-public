import { Filter } from "lucide-react";
import { useState } from "react";

import type { Task } from "@/shared/types/api";
import { useProject } from "@/web/contexts/ProjectContext";
import { useLabels } from "@/web/hooks/use-labels";
import { type TaskFilters, useTaskFilters } from "@/web/hooks/use-task-filters";

import { AssigneeFilter } from "./filters/AssigneeFilter";
import { DueDateFilter, type DueDateFilterValue } from "./filters/DueDateFilter";
import { FilterChips } from "./filters/FilterChips";
import { LabelFilter } from "./filters/LabelFilter";
import { PriorityFilter } from "./filters/PriorityFilter";
import { StatusFilter } from "./filters/StatusFilter";
import { LabelManagementDialog } from "./LabelManagementDialog";
import { SaveViewButton, ViewSwitcher } from "./ViewSwitcher";

export interface TaskFilterBarProps {
  tasks: Task[];
}

export function TaskFilterBar({ tasks }: TaskFilterBarProps) {
  const { members, project } = useProject();
  const filtersReturn = useTaskFilters(tasks);
  const { filters, setFilter, setFilters, hasActiveFilters, clearFilters } = filtersReturn;
  const { data: labelsData } = useLabels(project.id);
  const allLabels = labelsData?.labels ?? [];
  const [managementOpen, setManagementOpen] = useState(false);

  function handleDueDateChange(patch: Partial<DueDateFilterValue>) {
    const filterPatch: Partial<TaskFilters> = {};
    if (patch.from !== undefined) filterPatch.dueDateFrom = patch.from;
    if (patch.to !== undefined) filterPatch.dueDateTo = patch.to;
    if (patch.noDueDate !== undefined) filterPatch.noDueDate = patch.noDueDate;
    setFilters(filterPatch);
  }

  return (
    <div className="task-filter-bar">
      <div className="task-filter-bar__controls">
        <ViewSwitcher projectId={project.id} />
        <Filter size={14} className="text-fg-muted shrink-0" />

        <AssigneeFilter members={members} filtersReturn={filtersReturn} />
        <PriorityFilter
          selected={filters.priorities}
          onChange={(next) => setFilter("priorities", next)}
        />
        <StatusFilter filtersReturn={filtersReturn} />
        <DueDateFilter
          from={filters.dueDateFrom}
          to={filters.dueDateTo}
          noDueDate={filters.noDueDate}
          onChange={handleDueDateChange}
        />
        <LabelFilter
          options={allLabels}
          selected={filters.labelIds}
          onChange={(next) => setFilter("labelIds", next)}
          onManageLabels={() => setManagementOpen(true)}
        />

        {hasActiveFilters && (
          <>
            <SaveViewButton projectId={project.id} />
            <button type="button" className="task-filter-bar__clear" onClick={clearFilters}>
              Clear filters
            </button>
          </>
        )}
      </div>

      {hasActiveFilters && (
        <FilterChips
          filters={filters}
          members={members}
          labels={allLabels}
          filtersReturn={filtersReturn}
        />
      )}

      <LabelManagementDialog
        open={managementOpen}
        onClose={() => setManagementOpen(false)}
        projectId={project.id}
        labels={allLabels}
      />
    </div>
  );
}
