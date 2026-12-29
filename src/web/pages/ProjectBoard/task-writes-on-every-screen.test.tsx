import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Task, TaskDetail } from "@/shared/types/api";
import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { TaskDetailPanel } from "@/web/components/task/detail/TaskDetailPanel";
import { TaskDetailDialog } from "@/web/components/task/TaskDetailDialog";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import { ProjectProvider } from "@/web/contexts/ProjectContext";
import { deviceChanges } from "@/web/lib/api/client-writes";
import { activeOutbox, startOfflineRuntime, stopOfflineRuntime } from "@/web/lib/offline/runtime";
import { projectTasksQuery, taskQuery } from "@/web/lib/queries";
import MyTasks from "@/web/pages/MyTasks/MyTasks";
import ProjectListView from "@/web/pages/ProjectListView/ProjectListView";
import ProjectTimeline from "@/web/pages/ProjectTimeline/ProjectTimeline";
import {
  dueDateInDays,
  projectMemberFixture,
  taskFixture,
  taskGroupFixture,
} from "@/web/test-fixtures";

import ProjectBoard from "./ProjectBoard";

type DragEvent = { active: { id: string }; over: { id: string } | null };
const drag = vi.hoisted(() => {
  const ignore: (event: DragEvent) => void = () => {};
  return { start: ignore, over: ignore, end: ignore, cancel: () => {} };
});

vi.mock("@dnd-kit/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@dnd-kit/core")>()),
  DndContext: (props: {
    children: ReactNode;
    onDragStart: (event: DragEvent) => void;
    onDragOver?: (event: DragEvent) => void;
    onDragEnd: (event: DragEvent) => void;
    onDragCancel?: () => void;
  }) => {
    if (props.onDragOver && props.onDragCancel) {
      drag.start = props.onDragStart;
      drag.over = props.onDragOver;
      drag.end = props.onDragEnd;
      drag.cancel = props.onDragCancel;
    }
    return <>{props.children}</>;
  },
  DragOverlay: () => null,
}));
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", policy: DEFAULT_WORKSPACE_POLICY },
    role: "owner",
    members: WORKSPACE_MEMBERS,
  }),
}));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "user-1", name: "Ada" } } }),
}));
vi.mock("@/web/components/ui/AppShell", () => ({ useAppShell: () => ({ isMobile: false }) }));
vi.mock("@/web/hooks/use-project-freshness", () => ({ useProjectFreshness: () => {} }));
vi.mock("@/web/hooks/use-reduced-motion", () => ({ usePrefersReducedMotion: () => true }));

const MEMBERS = [
  projectMemberFixture({ userId: "user-1", role: "admin", user: { name: "Ada" } }),
  projectMemberFixture({ userId: "user-2", user: { name: "Bob", image: "/bob.png" } }),
];
const WORKSPACE_MEMBERS = MEMBERS.map(({ user: { image, ...person }, ...member }) => ({
  ...member,
  user: { ...person, image: image ?? undefined },
}));
const GROUPS = [
  taskGroupFixture({ id: "todo", name: "To Do", position: "a0" }),
  taskGroupFixture({ id: "done", name: "Done", position: "a1", isCompletionGroup: true }),
];
const REPORT = taskFixture({
  id: "t-1",
  title: "Weekly report",
  taskGroupId: "todo",
  position: "a1",
  priority: "low",
  cost: 1000,
  dueDate: dueDateInDays(0),
  assigneeId: "user-1",
  assigneeName: "Ada",
  recurrenceRule: { frequency: "weekly", interval: 1 },
});
const NEXT = taskFixture({
  ...REPORT,
  id: "t-2",
  title: "Next weekly report",
  position: "a2",
  dueDate: dueDateInDays(6),
  recurrenceParentId: "t-1",
});

type Handler = (method: string, path: string, body: unknown) => [number, unknown];
const server = {
  tasks: [] as Task[],
  readsAnswer: true,
  write: (() => [200, {}]) as Handler,
  writes: [] as { method: string; path: string; body: unknown }[],
};

function detailOf(id: string): TaskDetail {
  const task = server.tasks.find((t) => t.id === id) ?? REPORT;
  return { ...task, subtasks: [], commentCount: 0, labels: [] };
}

const completeOnServer: Handler = (_method, path, body) => {
  const reopening =
    path.endsWith("/uncomplete") || (body as { taskGroupId?: string }).taskGroupId === "todo";
  return [
    200,
    reopening
      ? { task: { ...REPORT, completed: false }, removedRecurringTaskId: "t-2" }
      : {
          task: { ...REPORT, completed: true, completedAt: "x", taskGroupId: "done" },
          nextRecurringTask: NEXT,
        },
  ];
};

function read(path: string): unknown {
  if (path.includes("/dashboard/my-tasks")) {
    const mine = server.tasks.filter((t) => !t.completed);
    return { tasks: mine.map((t) => ({ ...t, projectName: "Launch" })), nextCursor: null };
  }
  if (path === "/api/projects/proj-1") {
    return { project: { id: "proj-1", name: "Launch", status: "active", workspaceId: "ws-1" } };
  }
  if (path === "/api/projects/proj-1/tasks") return { tasks: server.tasks };
  if (path === "/api/projects/proj-1/members") return { members: MEMBERS };
  const task = /^\/api\/tasks\/([^/]+)$/.exec(path);
  if (task) return { task: detailOf(task[1]) };
  if (path.includes("/task-groups")) return { taskGroups: GROUPS };
  return {
    projects: [],
    labels: [],
    comments: [],
    activities: [],
    attachments: [],
    views: [],
    nextCursor: null,
  };
}

function answer(input: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? "GET";
  const json = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    );
  if (method === "GET") {
    return server.readsAnswer ? json(200, read(input)) : new Promise(() => {});
  }
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  server.writes.push({ method, path: input, body });
  return json(...server.write(method, input, body));
}

let qc: QueryClient;
let madeBefore = 0;
const writesMade = () => deviceChanges.made() - madeBefore;
const listed = (id = "t-1") =>
  qc.getQueryData(projectTasksQuery("proj-1").queryKey)?.tasks.find((t) => t.id === id);
const detail = () => qc.getQueryData(taskQuery("t-1").queryKey)?.task;

async function open(page: ReactElement, url = "/") {
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>{page}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
  await screen.findAllByText("Weekly report");
  await waitFor(() => expect(qc.isFetching()).toBe(0));
}

const inProject = (page: ReactElement) => (
  <ProjectProvider projectId="proj-1">{page}</ProjectProvider>
);
const openBoard = () => open(inProject(<ProjectBoard />));
const openBoardWithPanel = () =>
  open(
    inProject(
      <>
        <ProjectBoard />
        <TaskDetailPanel />
      </>
    ),
    "/?task=t-1"
  );

const user = () => userEvent.setup();
const click = async (name: string | RegExp, role = "button") =>
  user().click(await screen.findByRole(role, { name }));
const chooseInMenu = async (submenu: string, item: string | RegExp) => {
  await click("Task actions");
  await user().hover(await screen.findByRole("menuitem", { name: submenu }));
  await user().click(await screen.findByRole("menuitem", { name: item }));
};

async function dropOn(target: string) {
  const active = { id: "task-t-1" };
  act(() => drag.start({ active, over: null }));
  act(() => drag.over({ active, over: { id: target } }));
  await act(async () => {
    drag.end({ active, over: { id: target } });
    await Promise.resolve();
  });
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  onlineManager.setOnline(true);
  Object.assign(server, {
    tasks: [REPORT],
    readsAnswer: true,
    writes: [],
    write: completeOnServer,
  });
  vi.stubGlobal("fetch", vi.fn(answer));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  await startOfflineRuntime("user-1", qc);
  madeBefore = deviceChanges.made();
});

afterEach(() => {
  stopOfflineRuntime();
  qc.clear();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe("completing a recurring task shows its next occurrence without a refetch", () => {
  const tickCard = () => click(/complete/i, "checkbox");
  it.each<[string, () => Promise<void>, () => Promise<unknown>]>([
    ["ticking its card", openBoard, () => user().click(screen.getByRole("checkbox"))],
    ["moving it from the card's menu", openBoard, () => chooseInMenu("Move to", "Done")],
    ["dragging it to Done", openBoard, () => dropOn("group-done")],
    ["the panel's button", openBoardWithPanel, () => click("Mark complete")],
    ["ticking it on the timeline", () => open(inProject(<ProjectTimeline />)), tickCard],
  ])("%s", async (_, openScreen, complete) => {
    await openScreen();
    server.readsAnswer = false;
    await complete();
    expect(await screen.findByText("Next weekly report")).toBeInTheDocument();
  });

  it("the dialog's button, with the project's list behind it", async () => {
    await open(
      inProject(
        <>
          <ProjectListView />
          <TaskDetailDialog taskId="t-1" members={WORKSPACE_MEMBERS} open onClose={() => {}} />
        </>
      )
    );
    server.readsAnswer = false;
    await click("Mark complete");
    expect(await screen.findByText("Next weekly report")).toBeInTheDocument();
  });

  it("a bulk move from the list", async () => {
    await open(inProject(<ProjectListView />));
    server.readsAnswer = false;
    await click("Select row t-1", "checkbox");
    await click(/move/i);
    await click("Done", "menuitem");
    expect(await screen.findByText("Next weekly report")).toBeInTheDocument();
  });
});

describe("ticking a recurring task in My Tasks", () => {
  const tick = () => click(/complete/i, "checkbox");

  it("takes it out at once and leaves its next occurrence to the reload", async () => {
    await open(<MyTasks />);
    server.readsAnswer = false;
    await tick();
    await waitFor(() => expect(screen.queryByText("Weekly report")).not.toBeInTheDocument());
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(screen.queryByText("Next weekly report")).not.toBeInTheDocument();
  });

  it("shows its next occurrence once the list has reloaded", async () => {
    await open(<MyTasks />);
    server.tasks = [{ ...REPORT, completed: true, taskGroupId: "done" }, NEXT];
    await tick();
    expect(await screen.findByText("Next weekly report")).toBeInTheDocument();
  });
});

describe("reopening a recurring task removes its next occurrence without a refetch", () => {
  beforeEach(() => {
    server.tasks = [{ ...REPORT, completed: true, completedAt: "x", taskGroupId: "done" }, NEXT];
  });

  it.each<[string, () => Promise<void>, () => Promise<unknown>]>([
    ["unticking its card", openBoard, () => user().click(screen.getAllByRole("checkbox")[1])],
    ["dragging it out of Done", openBoard, () => dropOn("group-todo")],
    ["the panel's button", openBoardWithPanel, () => click("Completed, mark incomplete")],
  ])("%s", async (_, openScreen, reopen) => {
    await openScreen();
    expect(screen.getByText("Next weekly report")).toBeInTheDocument();
    server.readsAnswer = false;
    await reopen();
    await waitFor(() => expect(screen.queryByText("Next weekly report")).not.toBeInTheDocument());
    expect(listed()).toMatchObject({ completed: false, taskGroupId: "todo" });
  });
});

describe("offline", () => {
  const goOffline = () => act(() => onlineManager.setOnline(false));

  it("the panel shows an edit made on the card", async () => {
    await openBoardWithPanel();
    goOffline();
    await chooseInMenu("Assign to", /Bob$/);
    await waitFor(() => expect(listed()).toMatchObject({ assigneeName: "Bob" }));

    const panelRow = screen.getByText("Assigned to").parentElement!;
    await waitFor(() => expect(within(panelRow).getByText("Bob")).toBeInTheDocument());
    expect(listed()).toMatchObject({ assigneeId: "user-2", assigneeAvatarUrl: "/bob.png" });
    expect(server.writes).toEqual([]);
    expect(activeOutbox()?.getStatus().pending).toBe(1);
  });

  it("a drag to Done completes the task at once and is sent when the connection returns", async () => {
    await openBoard();
    goOffline();
    await dropOn("group-done");
    await waitFor(() => expect(listed()).toMatchObject({ completed: true, taskGroupId: "done" }));
    expect(server.writes).toEqual([]);

    server.tasks = [{ ...REPORT, completed: true, taskGroupId: "done" }, NEXT];
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText("Next weekly report")).toBeInTheDocument();
    expect(server.writes).toMatchObject([
      { method: "PATCH", path: "/api/tasks/t-1/move", body: { taskGroupId: "done" } },
    ]);
  });

  it("with offline saving off, a refused drag goes back and says why", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stopOfflineRuntime();
    vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("Internal error", "UnknownError");
    });
    await startOfflineRuntime("user-1", qc);
    vi.restoreAllMocks();
    await openBoard();
    goOffline();
    await dropOn("group-done");
    expect(await screen.findByText(/this change needs a connection/)).toBeInTheDocument();
    expect(listed()).toEqual(REPORT);
    expect(server.writes).toEqual([]);
  });
});

describe("a refusal", () => {
  beforeEach(() => {
    server.write = () => [403, { error: "Not yours" }];
  });

  it("puts a dragged card back and says so once", async () => {
    await openBoard();
    server.readsAnswer = false;
    await dropOn("group-done");
    expect(await screen.findAllByText("Failed to move task")).toHaveLength(1);
    expect(listed()).toEqual(REPORT);
    expect(detail()).toBeUndefined();
  });

  it("restores a bulk edit's refused tasks only, and reports how many", async () => {
    server.tasks = [REPORT, { ...NEXT, priority: "medium" }];
    server.write = (_method, path) =>
      path.includes("t-1")
        ? [403, { error: "No" }]
        : [200, { task: { ...NEXT, priority: "high" } }];
    await open(inProject(<ProjectListView />));
    server.readsAnswer = false;
    await click("Select row t-1", "checkbox");
    await click("Select row t-2", "checkbox");
    await click("Priority", "button");
    await click("High", "menuitem");

    expect(await screen.findAllByText("Failed to update 1 of 2 tasks")).toHaveLength(1);
    expect(listed("t-1")?.priority).toBe("low");
    expect(listed("t-2")?.priority).toBe("high");
  });
});

describe("a drag that isn't dropped", () => {
  it("shows the card in the column under it, and back in its own when cancelled", async () => {
    await openBoard();
    const active = { id: "task-t-1" };
    act(() => drag.start({ active, over: null }));
    act(() => drag.over({ active, over: { id: "group-done" } }));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(listed()?.taskGroupId).toBe("todo");

    act(() => drag.cancel());
    expect(listed()).toEqual(REPORT);
    expect(writesMade()).toBe(0);
  });
});

describe("a field focused and left unchanged", () => {
  async function teammateChanges(change: Partial<Task>) {
    server.tasks = [{ ...REPORT, ...change }];
    await act(async () => {
      await qc.refetchQueries({ queryKey: taskQuery("t-1").queryKey, exact: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("doesn't put the old title back over a teammate's", async () => {
    await openBoardWithPanel();
    await user().click(screen.getAllByTitle("Weekly report")[0]);
    const input = screen.getByDisplayValue("Weekly report");
    await teammateChanges({ title: "Monthly report" });
    act(() => input.blur());

    expect(await screen.findByTitle("Monthly report")).toBeInTheDocument();
    expect(writesMade()).toBe(0);
  });

  it("doesn't put the old cost back over a teammate's", async () => {
    await openBoardWithPanel();
    const input = screen.getByPlaceholderText("0.00");
    act(() => input.focus());
    await teammateChanges({ cost: 9900 });
    act(() => input.blur());

    await waitFor(() => expect(input).toHaveValue("99.00"));
    expect(writesMade()).toBe(0);
  });

  it("still saves what was typed", async () => {
    server.write = () => [200, { task: { ...REPORT, cost: 2550 } }];
    await openBoardWithPanel();
    const input = screen.getByPlaceholderText("0.00");
    await user().clear(input);
    await user().type(input, "25.50{Enter}");
    await waitFor(() =>
      expect(server.writes).toMatchObject([{ path: "/api/tasks/t-1", body: { cost: 2550 } }])
    );
  });
});
