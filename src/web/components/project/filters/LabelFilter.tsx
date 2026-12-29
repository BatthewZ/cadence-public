import { Settings, Tag } from "lucide-react";

import { Checkbox } from "@/web/components/form/Checkbox";
import { Badge } from "@/web/components/ui/Badge";
import { Popover } from "@/web/components/ui/Popover";
import { Text } from "@/web/components/ui/Text";
import { FILTER_NONE } from "@/web/hooks/use-task-filters";
import { toggleArrayValue } from "@/web/util/array";

export interface LabelFilterOption {
  id: string;
  name: string;
  color: string;
}

export interface LabelFilterProps {
  options: LabelFilterOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  onManageLabels?: () => void;
}

export function LabelFilter({ options, selected, onChange, onManageLabels }: LabelFilterProps) {
  const isActive = selected.length > 0;

  function toggle(labelId: string) {
    onChange(toggleArrayValue(selected, labelId));
  }

  return (
    <Popover placement="bottom-start">
      <Popover.Trigger asChild>
        <button
          type="button"
          className={`task-filter-bar__trigger ${isActive ? "task-filter-bar__trigger--active" : ""}`}
        >
          <Tag size={14} />
          Label
          {isActive && (
            <Badge variant="info" className="task-filter-bar__count">
              {selected.length}
            </Badge>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Content className="task-filter-bar__popover">
        <Text variant="body-3" weight="semibold" className="mb-2">
          Filter by label
        </Text>
        {options.length === 0 ? (
          <div className="task-filter-bar__empty">
            <Text variant="body-3" color="muted">
              {onManageLabels
                ? "No labels in this project yet."
                : "No labels in this workspace yet. Create labels inside a project."}
            </Text>
            {onManageLabels && (
              <button type="button" className="task-filter-bar__manage" onClick={onManageLabels}>
                <Settings size={12} />
                Manage labels
              </button>
            )}
          </div>
        ) : (
          <div className="task-filter-bar__popover-list">
            <label className="task-filter-bar__option">
              <Checkbox
                checked={selected.includes(FILTER_NONE)}
                onChange={() => toggle(FILTER_NONE)}
              />
              <span
                className="inline-block size-2.5 rounded-full shrink-0 border border-dashed border-border-strong"
                aria-hidden="true"
              />
              <span className="truncate">No label</span>
            </label>
            {options.map((lbl) => (
              <label key={lbl.id} className="task-filter-bar__option">
                <Checkbox checked={selected.includes(lbl.id)} onChange={() => toggle(lbl.id)} />
                <span
                  className="inline-block size-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: lbl.color }}
                />
                <span className="truncate">{lbl.name}</span>
              </label>
            ))}
          </div>
        )}
      </Popover.Content>
    </Popover>
  );
}
