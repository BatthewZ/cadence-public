import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dueDateInDays, taskFixture } from "@/web/test-fixtures";

import { SortableTaskCard } from "./TaskCard";

vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: () => ({
    project: { id: "proj-1", workspaceId: "ws-1" },
    members: [],
    taskGroups: [],
  }),
}));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast: vi.fn() }) }));

function LocationProbe() {
  return <div data-testid="location">{useLocation().search}</div>;
}

function renderCard(props: Parameters<typeof SortableTaskCard>[0]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SortableTaskCard {...props} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("SortableTaskCard due date", () => {
  it.each(["UTC", "America/New_York", "Australia/Sydney"])("shows the stored day in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    renderCard({ task: taskFixture({ dueDate: "2999-03-08T00:00:00.000Z" }) });
    expect(screen.getByText("Mar 8")).toBeInTheDocument();
  });

  it("marks open past work overdue, and finished past work not", () => {
    const dueDate = dueDateInDays(-3);
    const { container, unmount } = renderCard({ task: taskFixture({ dueDate }) });
    expect(container.querySelector(".text-status-error")).toBeInTheDocument();
    unmount();

    const done = renderCard({ task: taskFixture({ dueDate, completed: true }) });
    expect(done.container.querySelector(".text-status-error")).not.toBeInTheDocument();
  });
});

describe("SortableTaskCard checkbox", () => {
  it.each([
    { completed: false, name: 'Mark "Ship it" as complete' },
    { completed: true, name: 'Mark "Ship it" as incomplete' },
  ])("is named $name", ({ completed, name }) => {
    renderCard({ task: taskFixture({ title: "Ship it", completed }) });
    expect(screen.getByRole("checkbox", { name })).toBeInTheDocument();
  });
});

describe("SortableTaskCard selection", () => {
  async function ctrlClickCard() {
    const user = userEvent.setup();
    await user.keyboard("{Control>}");
    await user.click(screen.getByText("Task"));
    await user.keyboard("{/Control}");
  }

  it("selects on a modified click for an editor", async () => {
    const onToggleSelect = vi.fn();
    renderCard({ task: taskFixture(), onToggleSelect });
    await ctrlClickCard();
    expect(onToggleSelect).toHaveBeenCalledWith("task-1", expect.anything());
    expect(screen.getByTestId("location")).toBeEmptyDOMElement();
  });

  it("opens the task instead for someone who can't edit", async () => {
    const onToggleSelect = vi.fn();
    renderCard({ task: taskFixture(), onToggleSelect, canEditTasks: false });
    await ctrlClickCard();
    expect(onToggleSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent("?task=task-1");
  });
});
