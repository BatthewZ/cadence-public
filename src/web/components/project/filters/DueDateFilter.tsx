import { Calendar } from "lucide-react";
import { useState } from "react";

import { localToday } from "@/shared/lib/calendar-day";
import { Checkbox } from "@/web/components/form/Checkbox";
import { DateField } from "@/web/components/task/DateField";
import { Button } from "@/web/components/ui/Button";
import { Popover } from "@/web/components/ui/Popover";
import { Text } from "@/web/components/ui/Text";
import { addDays, endOfMonth, endOfWeek } from "@/web/util/date";

export interface DueDateFilterValue {
  from: string | null;
  to: string | null;
  noDueDate: boolean;
}

export interface DueDateFilterProps extends DueDateFilterValue {
  onChange: (patch: Partial<DueDateFilterValue>) => void;
}

export function DueDateFilter({ from, to, noDueDate, onChange }: DueDateFilterProps) {
  const isActive = Boolean(from || to) || noDueDate;
  const [replacements, setReplacements] = useState(0);

  function replaceDates(patch: Partial<DueDateFilterValue>) {
    setReplacements((count) => count + 1);
    onChange(patch);
  }

  function setQuickPick(type: "overdue" | "this-week" | "this-month") {
    const today = localToday();
    const range = {
      overdue: { from: null, to: addDays(today, -1) },
      "this-week": { from: today, to: endOfWeek(today) },
      "this-month": { from: today, to: endOfMonth(today) },
    };
    replaceDates(range[type]);
  }

  return (
    <Popover placement="bottom-start">
      <Popover.Trigger asChild>
        <button
          type="button"
          className={`task-filter-bar__trigger ${isActive ? "task-filter-bar__trigger--active" : ""}`}
        >
          <Calendar size={14} />
          Due date
        </button>
      </Popover.Trigger>
      <Popover.Content className="task-filter-bar__popover">
        <Text variant="body-3" weight="semibold" className="mb-2">
          Filter by due date
        </Text>

        <div className="task-filter-bar__date-inputs">
          <div className="task-filter-bar__date-label">
            <Text variant="body-3" color="muted" aria-hidden="true">
              From
            </Text>
            <DateField
              key={replacements}
              label="From"
              value={from}
              onSave={(from) => onChange({ from })}
            />
          </div>
          <div className="task-filter-bar__date-label">
            <Text variant="body-3" color="muted" aria-hidden="true">
              To
            </Text>
            <DateField key={replacements} label="To" value={to} onSave={(to) => onChange({ to })} />
          </div>
        </div>

        <div className="task-filter-bar__quick-picks">
          <Button size="sm" variant="ghost" onClick={() => setQuickPick("overdue")}>
            Overdue
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setQuickPick("this-week")}>
            This week
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setQuickPick("this-month")}>
            This month
          </Button>
        </div>

        <label className="task-filter-bar__option mt-2">
          <Checkbox checked={noDueDate} onChange={() => onChange({ noDueDate: !noDueDate })} />
          <span className="truncate">No due date</span>
        </label>

        {isActive && (
          <button
            type="button"
            className="task-filter-bar__clear mt-2"
            onClick={() => replaceDates({ from: null, to: null, noDueDate: false })}
          >
            Clear dates
          </button>
        )}
      </Popover.Content>
    </Popover>
  );
}
