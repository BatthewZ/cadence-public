import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";

import { Row, Stack } from "@/web/components/layout";
import { Button, Spinner, Text } from "@/web/components/ui";
import { IconButton } from "@/web/components/ui/IconButton";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useProject } from "@/web/contexts/ProjectContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useTaskFilters } from "@/web/hooks/use-task-filters";
import { addMonths } from "@/web/util/date";

import { CalendarGrid } from "./components/CalendarGrid";
import type { CalendarTask } from "./lib/month-grid";
import { buildMonthGrid, placeTasks } from "./lib/month-grid";

const MONTH_PARAM_RE = /^(\d{4})-(\d{2})$/;

interface MonthParts {
  year: number;
  monthIndex: number;
}

function parseMonthParam(raw: string | null): MonthParts | null {
  if (!raw) return null;
  const match = MONTH_PARAM_RE.exec(raw);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year: Number(match[1]), monthIndex: month - 1 };
}

function currentMonthParts(): MonthParts {
  const now = new Date();
  return { year: now.getFullYear(), monthIndex: now.getMonth() };
}

function formatMonthParam(parts: MonthParts): string {
  return `${parts.year}-${String(parts.monthIndex + 1).padStart(2, "0")}`;
}

export default function ProjectCalendar() {
  const { project, tasks, taskGroups, tasksError, refetchTasks } = useProject();
  useDocumentTitle(project ? `${project.name} — Calendar` : "Calendar");
  const { filteredTasks } = useTaskFilters(tasks);
  const [searchParams, setSearchParams] = useSearchParams();

  const month = parseMonthParam(searchParams.get("month")) ?? currentMonthParts();

  const handleMonthStep = useCallback(
    (delta: number) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const anchor = parseMonthParam(next.get("month")) ?? currentMonthParts();
          const moved = addMonths(new Date(anchor.year, anchor.monthIndex, 1), delta);
          next.set(
            "month",
            formatMonthParam({
              year: moved.getFullYear(),
              monthIndex: moved.getMonth(),
            })
          );
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const handleToday = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("month");
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  const handleTaskClick = useCallback(
    (task: CalendarTask) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("task", task.id);
          return next;
        },
        { replace: false }
      );
    },
    [setSearchParams]
  );

  const weeks = useMemo(
    () => buildMonthGrid(month.year, month.monthIndex),
    [month.year, month.monthIndex]
  );

  const layouts = useMemo(() => placeTasks(weeks, filteredTasks), [weeks, filteredTasks]);

  const colorByTaskId = useMemo(() => {
    const colorByGroupId = new Map(taskGroups.map((group) => [group.id, group.color]));
    const map = new Map<string, string>();
    for (const task of filteredTasks) {
      const color = colorByGroupId.get(task.taskGroupId);
      if (color) map.set(task.id, color);
    }
    return map;
  }, [taskGroups, filteredTasks]);

  if (!project) {
    return (
      <Row justify="center" className="py-r1">
        <Spinner />
      </Row>
    );
  }

  if (tasksError) {
    return <QueryErrorRetry message="Failed to load calendar data." onRetry={refetchTasks} />;
  }

  const monthLabel = new Date(month.year, month.monthIndex, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  return (
    <Stack gap="r3">
      <Row justify="between" align="center">
        <Text variant="h4">Calendar</Text>
        <Row gap="r5" align="center">
          <Button variant="ghost" size="sm" onClick={handleToday}>
            Today
          </Button>
          <IconButton aria-label="Previous month" onClick={() => handleMonthStep(-1)}>
            <ChevronLeft size={16} />
          </IconButton>
          <Text variant="h5" className="min-w-[9rem] text-center">
            {monthLabel}
          </Text>
          <IconButton aria-label="Next month" onClick={() => handleMonthStep(1)}>
            <ChevronRight size={16} />
          </IconButton>
        </Row>
      </Row>

      <CalendarGrid
        weeks={weeks}
        layouts={layouts}
        colorByTaskId={colorByTaskId}
        onTaskClick={handleTaskClick}
      />
    </Stack>
  );
}
