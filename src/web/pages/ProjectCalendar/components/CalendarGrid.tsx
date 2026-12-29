import { cn } from "@/web/util/style/style";

import type { CalendarTask, Week, WeekLayout } from "../lib/month-grid";
import { MAX_LANES } from "../lib/month-grid";
import { CalendarDayCell } from "./CalendarDayCell";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const WEEK_TEMPLATE_ROWS = `auto repeat(${MAX_LANES}, minmax(0, auto)) minmax(0, 1fr)`;

export function CalendarGrid({
  weeks,
  layouts,
  colorByTaskId,
  onTaskClick,
}: {
  weeks: Week[];
  layouts: WeekLayout[];
  colorByTaskId: ReadonlyMap<string, string>;
  onTaskClick: (task: CalendarTask) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border-default">
      <div className="grid grid-cols-7 border-b border-border-default bg-surface-1">
        {WEEKDAY_LABELS.map((label) => (
          <div key={label} className="py-r6 text-center text-body-3 text-fg-muted">
            {label}
          </div>
        ))}
      </div>

      {weeks.map((week, w) => {
        const layout = layouts[w];
        const isLastWeek = w === weeks.length - 1;

        return (
          <div
            key={week[0].iso}
            className="grid min-h-28 grid-cols-7"
            style={{ gridTemplateRows: WEEK_TEMPLATE_ROWS }}
          >
            {week.map((day, i) => {
              const col = i + 1;
              const chips = layout.chipsByIso[day.iso] ?? [];
              const spanTasks = layout.segments
                .filter((s) => s.colStart <= col && col <= s.colEnd)
                .map((s) => s.task);
              return (
                <CalendarDayCell
                  key={day.iso}
                  day={day}
                  col={col}
                  isLastWeek={isLastWeek}
                  chips={chips}
                  dayTasks={[...spanTasks, ...chips]}
                  onTaskClick={onTaskClick}
                />
              );
            })}

            {layout.segments.map((seg) => {
              const color = colorByTaskId.get(seg.task.id);
              return (
                <button
                  key={`${seg.task.id}:${seg.colStart}`}
                  type="button"
                  onClick={() => onTaskClick(seg.task)}
                  title={seg.task.title}
                  className={cn(
                    "mb-px flex min-w-0 cursor-pointer items-center px-r6 py-0.5 text-left text-body-3 duration-fast hover:opacity-80",
                    seg.clippedLeft ? "rounded-l-none" : "ml-0.5 rounded-l",
                    seg.clippedRight ? "rounded-r-none" : "mr-0.5 rounded-r",
                    !color && "bg-surface-3",
                    seg.task.completed ? "line-through text-fg-muted" : "text-fg-primary"
                  )}
                  style={{
                    gridColumn: `${seg.colStart} / ${seg.colEnd + 1}`,
                    gridRow: seg.lane + 2,
                    backgroundColor: color ? `${color}33` : undefined,
                  }}
                >
                  <span className="truncate">{seg.task.title}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
