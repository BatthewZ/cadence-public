import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { dueDateInDays } from "@/web/test-fixtures";

import { UpcomingTasksSection } from "./UpcomingTasks";

function renderTask(daysAway: number, completed = false) {
  render(
    <MemoryRouter>
      <UpcomingTasksSection
        upcomingTasks={[
          {
            id: "t-1",
            title: "Ship it",
            completed,
            priority: "low",
            dueDate: dueDateInDays(daysAway),
            assigneeId: "user-1",
            taskGroupId: "group-1",
            taskGroupName: "To Do",
          },
        ]}
        onTaskClick={vi.fn()}
        projectId="proj-1"
        workspaceSlug="test"
      />
    </MemoryRouter>
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(["UTC", "America/New_York", "Australia/Sydney"])(
  "colours a deadline by the person's days until it in %s",
  (zone) => {
    vi.stubEnv("TZ", zone);
    renderTask(4);
    expect(screen.getByText(/^\w{3}, /)).toHaveClass("text-status-warning");
  }
);

it("calls today's deadline Today", () => {
  renderTask(0);
  expect(screen.getByText("Today")).toHaveClass("text-status-error");
});

it("gives finished past work a plain date", () => {
  renderTask(-3, true);
  expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
  expect(screen.getByText(/^\w{3} \d+$/)).toHaveClass("text-fg-secondary");
});
