import { useState } from "react";

import { type CalendarDay, calendarDayToLocalDate } from "@/shared/lib/calendar-day";
import { Stack } from "@/web/components/layout";
import { Popover } from "@/web/components/ui/Popover";
import { Text } from "@/web/components/ui/Text";

import type { CalendarTask } from "../lib/month-grid";
import { CalendarTaskChip } from "./CalendarTaskChip";

function formatDayLabel(iso: CalendarDay): string {
  return calendarDayToLocalDate(iso).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function DayOverflowPopover({
  iso,
  hiddenCount,
  tasks,
  onTaskClick,
}: {
  iso: CalendarDay;
  hiddenCount: number;
  tasks: CalendarTask[];
  onTaskClick: (task: CalendarTask) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen} placement="bottom-start">
      <Popover.Trigger className="w-full cursor-pointer rounded px-r6 py-0.5 text-left text-body-3 text-fg-muted duration-fast hover:bg-surface-2 hover:text-fg-primary">
        +{hiddenCount} more
      </Popover.Trigger>
      <Popover.Content className="w-64 !p-r5">
        <Stack gap="r6">
          <Text variant="body-3" color="muted" className="px-r6 font-medium">
            {formatDayLabel(iso)}
          </Text>
          {tasks.map((task) => (
            <CalendarTaskChip
              key={task.id}
              task={task}
              onClick={(t) => {
                setOpen(false);
                onTaskClick(t);
              }}
            />
          ))}
        </Stack>
      </Popover.Content>
    </Popover>
  );
}
