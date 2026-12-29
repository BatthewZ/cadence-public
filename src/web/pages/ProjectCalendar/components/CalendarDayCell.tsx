import { calendarDayToLocalDate } from "@/shared/lib/calendar-day";
import { cn } from "@/web/util/style/style";

import type { CalendarTask, GridDay } from "../lib/month-grid";
import { MAX_LANES } from "../lib/month-grid";
import { CalendarTaskChip } from "./CalendarTaskChip";
import { DayOverflowPopover } from "./DayOverflowPopover";

export const CHIP_BUDGET = 2;

export function CalendarDayCell({
  day,
  col,
  isLastWeek,
  chips,
  dayTasks,
  onTaskClick,
}: {
  day: GridDay;
  col: number;
  isLastWeek: boolean;
  chips: CalendarTask[];
  dayTasks: CalendarTask[];
  onTaskClick: (task: CalendarTask) => void;
}) {
  const dayNumber = calendarDayToLocalDate(day.iso).getDate();
  const visibleChips = chips.length > CHIP_BUDGET ? chips.slice(0, CHIP_BUDGET) : chips;
  const hiddenCount = chips.length - visibleChips.length;

  return (
    <>
      <div
        className={cn(
          "border-border-default",
          col < 7 && "border-r",
          !isLastWeek && "border-b",
          day.inMonth ? "bg-surface-0" : "bg-surface-1"
        )}
        style={{ gridColumn: col, gridRow: "1 / -1" }}
      />

      <div className="flex justify-end px-r6 pt-r6 pb-r6" style={{ gridColumn: col, gridRow: 1 }}>
        {day.isToday ? (
          <span
            aria-current="date"
            className="inline-flex size-6 items-center justify-center rounded-full bg-accent text-body-3 font-medium text-fg-on-accent"
          >
            {dayNumber}
          </span>
        ) : (
          <span
            className={cn(
              "inline-flex size-6 items-center justify-center text-body-3",
              day.inMonth ? "text-fg-secondary" : "text-fg-muted"
            )}
          >
            {dayNumber}
          </span>
        )}
      </div>

      <div
        data-date={day.iso}
        className="flex min-w-0 flex-col gap-px px-0.5 pb-0.5"
        style={{ gridColumn: col, gridRow: MAX_LANES + 2 }}
      >
        {visibleChips.map((task) => (
          <CalendarTaskChip key={task.id} task={task} onClick={onTaskClick} />
        ))}
        {hiddenCount > 0 && (
          <DayOverflowPopover
            iso={day.iso}
            hiddenCount={hiddenCount}
            tasks={dayTasks}
            onTaskClick={onTaskClick}
          />
        )}
      </div>
    </>
  );
}
