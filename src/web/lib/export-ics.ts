import { toCalendarDay } from "@/shared/lib/calendar-day";
import { generateICS, type ICSEvent } from "@/shared/lib/ics";
import type { Task } from "@/shared/types/api";
import { addDays } from "@/web/util/date";

export type ExportableTask = Pick<
  Task,
  "id" | "title" | "description" | "startDate" | "dueDate" | "completed"
>;

export function projectTasksToICSEvents(
  tasks: ExportableTask[],
  dtstamp: Date = new Date()
): ICSEvent[] {
  const events: ICSEvent[] = [];
  for (const task of tasks) {
    const startDay = toCalendarDay(task.startDate);
    const dueDay = toCalendarDay(task.dueDate);
    if (!startDay && !dueDay) continue;

    const lastDay = dueDay ?? startDay!;
    const firstDay = startDay && startDay < lastDay ? startDay : lastDay;
    events.push({
      uid: `task-${task.id}@cadence`,
      summary: task.title,
      ...(task.description ? { description: task.description } : {}),
      startDate: firstDay,
      endDateExclusive: addDays(lastDay, 1),
      dtstamp,
      ...(task.completed ? { status: "COMPLETED" as const } : {}),
    });
  }
  return events;
}

export function icsFileName(projectName: string): string {
  const cleaned = Array.from(projectName)
    .map((ch) => (ch < " " || ch === "\u007f" || '/\\:*?"<>|'.includes(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return `${cleaned === "" ? "calendar" : cleaned}.ics`;
}

export function buildProjectICS(
  projectName: string,
  tasks: ExportableTask[],
  dtstamp: Date = new Date()
): string {
  return generateICS({
    calendarName: projectName,
    events: projectTasksToICSEvents(tasks, dtstamp),
  });
}

export function downloadProjectICS(projectName: string, tasks: ExportableTask[]): number {
  const events = projectTasksToICSEvents(tasks);
  if (events.length === 0) return 0;

  const ics = generateICS({ calendarName: projectName, events });
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = icsFileName(projectName);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return events.length;
}
