import { Check, Settings, Tag } from "lucide-react";
import { useMemo, useState } from "react";

import type { TaskLabelInfo } from "@/shared/schemas/label";
import { SearchInput } from "@/web/components/form/SearchInput";
import { Popover } from "@/web/components/ui/Popover";
import { Text } from "@/web/components/ui/Text";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useLabels } from "@/web/hooks/use-labels";
import { assignLabel, type TaskLabelInput, unassignLabel } from "@/web/lib/writes/labels";
import { useWrite } from "@/web/lib/writes/use-write";

import { LabelChip } from "./LabelChip";
import { LabelManagementDialog } from "./LabelManagementDialog";

interface TaskLabelPickerProps {
  task: TaskLabelInput["task"] & { labels?: TaskLabelInfo[] };
  readOnly?: boolean;
}

export function TaskLabelPicker({ task, readOnly = false }: TaskLabelPickerProps) {
  const { projectId } = task;
  const assignedLabels = task.labels ?? [];
  const { workspace } = useWorkspace();
  const { data: labelsData } = useLabels(projectId);
  const assign = useWrite(assignLabel);
  const unassign = useWrite(unassignLabel);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [managementOpen, setManagementOpen] = useState(false);

  const allLabels = useMemo(() => labelsData?.labels ?? [], [labelsData?.labels]);
  const assignedIds = new Set(assignedLabels.map((l) => l.id));

  const filteredLabels = useMemo(() => {
    if (!search.trim()) return allLabels;
    const q = search.toLowerCase();
    return allLabels.filter((l) => l.name.toLowerCase().includes(q));
  }, [allLabels, search]);

  async function toggle(label: TaskLabelInfo) {
    const change = assignedIds.has(label.id) ? unassign : assign;
    setSaving(true);
    await change({ task, workspaceId: workspace.id, label });
    setSaving(false);
  }

  if (readOnly) {
    if (assignedLabels.length === 0) return null;
    return (
      <div className="task-label-picker__chips">
        {assignedLabels.map((lbl) => (
          <LabelChip key={lbl.id} label={lbl} />
        ))}
      </div>
    );
  }

  return (
    <>
      <Popover placement="bottom-start" portal={false}>
        <Popover.Trigger asChild>
          <button type="button" className="task-label-picker__trigger">
            <Tag size={14} />
            {assignedLabels.length > 0 ? (
              <span className="task-label-picker__chips">
                {assignedLabels.map((lbl) => (
                  <LabelChip key={lbl.id} label={lbl} />
                ))}
              </span>
            ) : (
              <span className="text-fg-muted">Labels</span>
            )}
          </button>
        </Popover.Trigger>
        <Popover.Content className="task-label-picker__popover">
          <Text variant="body-3" weight="semibold" className="mb-2">
            Labels
          </Text>

          {allLabels.length > 5 && (
            <SearchInput
              value={search}
              onChange={setSearch}
              size="sm"
              placeholder="Search labels..."
              className="mb-2"
            />
          )}

          <div className="task-label-picker__list">
            {filteredLabels.map((lbl) => {
              const isAssigned = assignedIds.has(lbl.id);
              return (
                <button
                  key={lbl.id}
                  type="button"
                  className={`task-label-picker__option ${isAssigned ? "task-label-picker__option--active" : ""}`}
                  onClick={() => void toggle(lbl)}
                  disabled={saving}
                >
                  <span
                    className="task-label-picker__swatch"
                    style={{ backgroundColor: lbl.color }}
                  />
                  <span className="task-label-picker__label-name truncate">{lbl.name}</span>
                  {isAssigned && <Check size={14} className="task-label-picker__check" />}
                </button>
              );
            })}

            {filteredLabels.length === 0 && (
              <Text variant="body-3" color="muted" className="py-2 text-center">
                {allLabels.length === 0 ? "No labels created yet" : "No labels found"}
              </Text>
            )}
          </div>

          <button
            type="button"
            className="task-label-picker__manage"
            onClick={() => setManagementOpen(true)}
          >
            <Settings size={12} />
            Manage labels
          </button>
        </Popover.Content>
      </Popover>

      <LabelManagementDialog
        open={managementOpen}
        onClose={() => setManagementOpen(false)}
        projectId={projectId}
        labels={allLabels}
      />
    </>
  );
}
