import { Calendar } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { CalendarDay } from "@/shared/lib/calendar-day";
import { DateField } from "@/web/components/task/DateField";
import { Button } from "@/web/components/ui/Button";
import { Popover } from "@/web/components/ui/Popover";
import { Text } from "@/web/components/ui/Text";
import type { Placement } from "@/web/hooks/use-floating";
import { formatDay } from "@/web/util/date";

interface DueDatePopoverProps {
  onSelect: (day: CalendarDay | null) => void;
  placement?: Placement;
  currentDate?: string | null;
  trigger?: ReactNode;
}

export function DueDatePopover({
  onSelect,
  placement = "top-start",
  currentDate,
  trigger,
}: DueDatePopoverProps) {
  const [open, setOpen] = useState(false);
  const shownDate = formatDay(currentDate, { month: "short", day: "numeric" });

  const select = (day: CalendarDay | null) => {
    onSelect(day);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen} placement={placement}>
      <Popover.Trigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="sm">
            <Calendar size={14} />
            <span className="hidden sm:inline ml-1">{shownDate ?? "Due date"}</span>
          </Button>
        )}
      </Popover.Trigger>
      <Popover.Content className="bg-surface-0 border border-border-default rounded-lg shadow-xl p-3 flex flex-col gap-2">
        <Text variant="body-3" weight="semibold">
          Set due date
        </Text>
        <DateField
          label="Due date"
          value={currentDate}
          onSave={select}
          className="text-body-3"
          clearControl={
            <Button variant="ghost" size="sm" className="mt-2 w-full">
              Clear due date
            </Button>
          }
        />
      </Popover.Content>
    </Popover>
  );
}
