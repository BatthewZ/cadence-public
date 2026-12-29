import { X } from "lucide-react";

import type { LabelWithCount, ProjectMember } from "@/shared/types/api";
import { FILTER_NONE, type UseTaskFiltersReturn } from "@/web/hooks/use-task-filters";
import { getPriorityLabel } from "@/web/util/task-display";

export function FilterChips({
  filters,
  members,
  labels,
  filtersReturn,
}: {
  filters: UseTaskFiltersReturn["filters"];
  members: ProjectMember[];
  labels: LabelWithCount[];
  filtersReturn: UseTaskFiltersReturn;
}) {
  const { clearFilter } = filtersReturn;

  return (
    <div className="task-filter-bar__chips">
      {filters.assigneeIds.includes(FILTER_NONE) && (
        <span className="task-filter-bar__chip">
          Unassigned
          <button
            type="button"
            onClick={() =>
              filtersReturn.setFilter(
                "assigneeIds",
                filters.assigneeIds.filter((a) => a !== FILTER_NONE)
              )
            }
            aria-label="Remove unassigned filter"
          >
            <X size={12} />
          </button>
        </span>
      )}

      {filters.assigneeIds
        .filter((id) => id !== FILTER_NONE)
        .map((id) => {
          const member = members.find((m) => m.userId === id);
          return (
            <span key={`assignee-${id}`} className="task-filter-bar__chip">
              {member?.user.name ?? "Unknown"}
              <button
                type="button"
                onClick={() =>
                  filtersReturn.setFilter(
                    "assigneeIds",
                    filters.assigneeIds.filter((a) => a !== id)
                  )
                }
                aria-label={`Remove filter for ${member?.user.name ?? id}`}
              >
                <X size={12} />
              </button>
            </span>
          );
        })}

      {filters.priorities.map((priority) => (
        <span key={`priority-${priority}`} className="task-filter-bar__chip">
          {getPriorityLabel(priority)}
          <button
            type="button"
            onClick={() =>
              filtersReturn.setFilter(
                "priorities",
                filters.priorities.filter((p) => p !== priority)
              )
            }
            aria-label={`Remove priority filter ${priority}`}
          >
            <X size={12} />
          </button>
        </span>
      ))}

      {filters.completed !== null && (
        <span className="task-filter-bar__chip">
          {filters.completed ? "Completed" : "Active"}
          <button
            type="button"
            onClick={() => clearFilter("completed")}
            aria-label="Remove status filter"
          >
            <X size={12} />
          </button>
        </span>
      )}

      {(filters.dueDateFrom || filters.dueDateTo) && (
        <span className="task-filter-bar__chip">
          {filters.dueDateFrom && filters.dueDateTo
            ? `${filters.dueDateFrom} — ${filters.dueDateTo}`
            : filters.dueDateFrom
              ? `From ${filters.dueDateFrom}`
              : `Until ${filters.dueDateTo}`}
          <button
            type="button"
            onClick={() => filtersReturn.setFilters({ dueDateFrom: null, dueDateTo: null })}
            aria-label="Remove due date filter"
          >
            <X size={12} />
          </button>
        </span>
      )}

      {filters.noDueDate && (
        <span className="task-filter-bar__chip">
          No due date
          <button
            type="button"
            onClick={() => clearFilter("noDueDate")}
            aria-label="Remove no due date filter"
          >
            <X size={12} />
          </button>
        </span>
      )}

      {filters.labelIds.includes(FILTER_NONE) && (
        <span className="task-filter-bar__chip">
          No label
          <button
            type="button"
            onClick={() =>
              filtersReturn.setFilter(
                "labelIds",
                filters.labelIds.filter((lid) => lid !== FILTER_NONE)
              )
            }
            aria-label="Remove no label filter"
          >
            <X size={12} />
          </button>
        </span>
      )}

      {filters.labelIds
        .filter((id) => id !== FILTER_NONE)
        .map((id) => {
          const lbl = labels.find((l) => l.id === id);
          return (
            <span key={`label-${id}`} className="task-filter-bar__chip">
              <span
                className="inline-block size-2 rounded-full"
                style={{ backgroundColor: lbl?.color }}
              />
              {lbl?.name ?? "Unknown"}
              <button
                type="button"
                onClick={() =>
                  filtersReturn.setFilter(
                    "labelIds",
                    filters.labelIds.filter((lid) => lid !== id)
                  )
                }
                aria-label={`Remove label filter ${lbl?.name ?? id}`}
              >
                <X size={12} />
              </button>
            </span>
          );
        })}
    </div>
  );
}
