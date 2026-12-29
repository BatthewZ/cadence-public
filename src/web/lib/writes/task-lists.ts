import { hashKey, type QueryKey } from "@tanstack/react-query";

import { type CalendarDay, toCalendarDay, utcToday } from "@/shared/lib/calendar-day";
import { getTimeBucket, type TimeBucket } from "@/shared/lib/time-bucket";

import { editCached, type EditRows, type RowCopy } from "./cached-rows";

type Rows = readonly { id: string }[];
type DashboardPage = {
  tasks?: Rows;
  overdueTasks?: Rows;
  upcomingTasks?: Rows;
  buckets?: Record<string, Rows>;
};
type Dashboard = DashboardPage & { pages?: DashboardPage[] };

const LISTS = ["tasks", "overdueTasks", "upcomingTasks"] as const;

function editPage<P extends DashboardPage>(page: P, place: string, change: EditRows): P {
  const edited = { ...page };
  for (const list of LISTS) {
    const rows = page[list];
    if (rows) edited[list] = change(rows, `${place}:${list}`);
  }
  if (page.buckets) {
    edited.buckets = Object.fromEntries(
      Object.entries(page.buckets).map(([name, rows]) => [name, change(rows, `${place}:${name}`)])
    );
  }
  return edited;
}

export function listsOnDashboards(dashboard: QueryKey): RowCopy {
  return {
    edit: (qc, change) => {
      for (const { queryKey } of qc.getQueryCache().findAll({ queryKey: dashboard })) {
        const place = hashKey(queryKey);
        editCached<Dashboard>(qc, queryKey, (data) => ({
          ...editPage(data, place, change),
          ...(data.pages && {
            pages: data.pages.map((page, i) => editPage(page, `${place}:${i}`, change)),
          }),
        }));
      }
    },
  };
}

interface ListedTask {
  dueDate: string | null;
  completed?: boolean;
  assigneeId?: string | null;
}

const isOpen = (task: ListedTask) => !task.completed;

function isPastDue(task: ListedTask, today: CalendarDay): boolean | null {
  const day = toCalendarDay(task.dueDate);
  return day && day < today;
}

const byDueDate = (a: ListedTask, b: ListedTask) =>
  new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime();

export const shownInMyTasks = <T extends ListedTask>(tasks: readonly T[], me: string | undefined) =>
  tasks.filter((task) => isOpen(task) && (task.assigneeId === undefined || task.assigneeId === me));

export const shownInOverdue = <T extends ListedTask>(tasks: readonly T[]) =>
  tasks.filter((task) => isOpen(task) && isPastDue(task, utcToday()));

export function splitByDeadline<Late extends ListedTask, Next extends ListedTask>(
  {
    overdueTasks,
    upcomingTasks,
  }: { overdueTasks: readonly Late[]; upcomingTasks: readonly Next[] },
  today = utcToday()
): { overdue: (Late | Next)[]; upcoming: (Late | Next)[] } {
  const open = [...overdueTasks, ...upcomingTasks].filter(isOpen);
  return {
    overdue: open.filter((task) => isPastDue(task, today) === true).sort(byDueDate),
    upcoming: open.filter((task) => isPastDue(task, today) === false).sort(byDueDate),
  };
}

export function shownInUpcoming<T extends ListedTask>(
  tasks: readonly T[]
): Record<TimeBucket, T[]> {
  const buckets: Record<TimeBucket, T[]> = {
    overdue: [],
    today: [],
    this_week: [],
    next_week: [],
    this_month: [],
    later: [],
  };
  const dated = tasks.flatMap((task) =>
    isOpen(task) && toCalendarDay(task.dueDate) ? [{ task, due: new Date(task.dueDate!) }] : []
  );
  dated.sort((a, b) => a.due.getTime() - b.due.getTime());
  for (const { task, due } of dated) buckets[getTimeBucket(due)].push(task);
  return buckets;
}
