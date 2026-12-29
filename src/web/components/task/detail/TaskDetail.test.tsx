import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import type { Comment, TaskDetail } from "@/shared/types/api";
import { DEFAULT_WORKSPACE_POLICY } from "@/shared/types/workspace-policy";
import { ToastProvider } from "@/web/components/ui/ToastContext";
import { projectMembersQuery, taskQuery } from "@/web/lib/queries";
import {
  commentFixture,
  projectMemberFixture,
  subtaskFixture,
  taskDetailFixture,
  taskGroupFixture,
} from "@/web/test-fixtures";

import { TaskDetailDialog } from "../TaskDetailDialog";
import { forgetTaskDrafts } from "./task-drafts";
import { TaskDetailPanel } from "./TaskDetailPanel";

const viewer = vi.hoisted(() => ({ id: "", workspaceRole: "owner" }));

vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme", slug: "acme", policy: DEFAULT_WORKSPACE_POLICY },
    role: viewer.workspaceRole,
    members: [],
  }),
}));
vi.mock("@/web/lib/auth/auth-client", () => ({
  useSession: () => ({ data: { user: { id: viewer.id, name: "Ada" } } }),
}));
vi.mock("@/web/components/ui/AppShell", () => ({ useAppShell: () => ({ isMobile: false }) }));

const GROUPS = [
  taskGroupFixture({ id: "todo", name: "To Do", position: "a0" }),
  taskGroupFixture({ id: "done", name: "Done", position: "a1", isCompletionGroup: true }),
];
const REPORT = taskDetailFixture({
  title: "Weekly report",
  description: "Numbers for Monday",
  taskGroupId: "todo",
  dueDate: "2026-03-08T00:00:00.000Z",
  subtasks: [subtaskFixture({ title: "Collect numbers" })],
  commentCount: 1,
});
const INVOICE = taskDetailFixture({ id: "task-2", title: "Send invoice", taskGroupId: "todo" });

const PICTURE = {
  id: "a-1",
  uploadId: "u-1",
  filename: "chart.png",
  mimeType: "image/png",
  size: 1024,
  url: "/api/uploads/chart.png",
  uploaderName: "Ada",
  uploaderImage: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

interface Write {
  method: string;
  path: string;
  body: Record<string, unknown>;
  answer: (status: number, body: unknown) => void;
}

const server = {
  tasks: {} as Record<string, TaskDetail>,
  comments: [] as Comment[],
  writes: [] as Write[],
  rosterStatus: 200,
};

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function read(path: string): Response {
  const task = /^\/api\/tasks\/([^/?]+)$/.exec(path);
  if (task) return respond(200, { task: server.tasks[task[1]] });
  if (path.includes("/tasks/task-1/comments")) return respond(200, { comments: server.comments });
  if (path.includes("/task-groups")) return respond(200, { taskGroups: GROUPS });
  if (path.endsWith("/members")) {
    const members = [projectMemberFixture({ userId: viewer.id, role: "member" })];
    return respond(server.rosterStatus, { members, error: "Down" });
  }
  return respond(200, { comments: [], labels: [], activities: [], attachments: [PICTURE] });
}

function fetchFromServer(path: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? "GET";
  if (method === "GET") return Promise.resolve(read(path));
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Write["body"]) : {};
  return new Promise((resolve) => {
    const answer: Write["answer"] = (status, reply) => resolve(respond(status, reply));
    server.writes.push({ method, path, body, answer });
  });
}

const write = async (index = 0) => {
  await waitFor(() => expect(server.writes.length).toBeGreaterThan(index));
  return server.writes[index];
};

async function answerWrite(status: number, body: unknown, index = 0) {
  const { answer } = await write(index);
  await act(async () => {
    answer(status, body);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function Screen({
  onOpen,
  onClose,
  children,
}: {
  onOpen: (id: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <button onClick={() => onOpen("task-1")}>Open report</button>
      <button onClick={() => onOpen("task-2")}>Open invoice</button>
      <button onClick={onClose}>Close from outside</button>
      {children}
    </>
  );
}

function BoardWithPanel() {
  const [, setParams] = useSearchParams();
  return (
    <Screen onOpen={(task) => setParams({ task })} onClose={() => setParams({})}>
      <TaskDetailPanel />
    </Screen>
  );
}

function DashboardWithDialog() {
  const [taskId, setTaskId] = useState<string | null>(null);
  return (
    <Screen onOpen={setTaskId} onClose={() => setTaskId(null)}>
      {taskId && (
        <TaskDetailDialog taskId={taskId} members={[]} open onClose={() => setTaskId(null)} />
      )}
    </Screen>
  );
}

let qc: QueryClient;

function renderAt(url: string) {
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/board/:projectId" element={<BoardWithPanel />} />
            <Route path="/projects/:projectId/dashboard" element={<DashboardWithDialog />} />
            <Route path="/my-tasks" element={<DashboardWithDialog />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const show = (task: "report" | "invoice") => fireEvent.click(screen.getByText(`Open ${task}`));

async function openReport(url: string) {
  renderAt(url);
  screen.getByText("Open report").focus();
  show("report");
  await screen.findByText("Numbers for Monday");
  await waitFor(() => expect(qc.isFetching()).toBe(0));
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const isOpen = () => screen.queryByRole("button", { name: /^Close (task|panel|dialog)$/ }) !== null;

function pressEscape() {
  const isUnused = fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  const modals = document.querySelectorAll("dialog[open]");
  act(() => {
    if (isUnused) modals.item(modals.length - 1)?.dispatchEvent(new Event("cancel"));
  });
}

const expectClosed = () => waitFor(() => expect(isOpen()).toBe(false));

async function closeWithoutBlur() {
  fireEvent.click(screen.getByText("Close from outside"));
  await expectClosed();
}

async function reopenReport() {
  show("report");
  await screen.findByText("Numbers for Monday");
}

async function retype(field: HTMLElement, text: string) {
  await userEvent.clear(field);
  await userEvent.type(field, text);
}

async function teammateChanges(change: Partial<TaskDetail>) {
  server.tasks["task-1"] = { ...server.tasks["task-1"], ...change };
  await act(async () => {
    await qc.refetchQueries({ queryKey: taskQuery("task-1").queryKey, exact: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  Object.assign(viewer, { id: crypto.randomUUID(), workspaceRole: "owner" });
  Object.assign(server, {
    tasks: { "task-1": REPORT, "task-2": INVOICE },
    comments: [commentFixture({ body: "Looks good", authorId: viewer.id })],
    writes: [],
    rosterStatus: 200,
  });
  vi.stubGlobal("fetch", vi.fn(fetchFromServer));
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
});

afterEach(() => {
  onlineManager.setOnline(true);
  qc.clear();
  vi.unstubAllGlobals();
});

describe.each([
  ["the panel", "/board/proj-1"],
  ["the dialog", "/my-tasks"],
])("a task in %s", (_, url) => {
  describe("Escape", () => {
    it("closes an open picker first, then the task", async () => {
      await openReport(url);
      await click("To Do");
      expect(screen.getByText("Group", { selector: "p" })).toBeInTheDocument();
      pressEscape();
      await waitFor(() =>
        expect(screen.queryByText("Group", { selector: "p" })).not.toBeInTheDocument()
      );
      expect(isOpen()).toBe(true);
      pressEscape();
      await expectClosed();
    });

    it("closes a picture opened from the task first, and returns to its thumbnail", async () => {
      await openReport(url);
      const thumbnail = screen.getByAltText("chart.png").closest("button");
      act(() => thumbnail?.focus());
      fireEvent.click(screen.getByAltText("chart.png"));
      expect(screen.getByRole("dialog", { name: "Image preview" })).toBeInTheDocument();
      button("Close preview").focus();
      pressEscape();
      expect(screen.queryByRole("dialog", { name: "Image preview" })).not.toBeInTheDocument();
      expect(isOpen()).toBe(true);
      expect(thumbnail).toHaveFocus();
    });

    it("closes the delete question first, then the task", async () => {
      await openReport(url);
      await click("Delete task");
      const question = screen.getByText("Delete Task").closest("dialog");
      expect(question).toHaveAttribute("open");
      button("Cancel").focus();
      pressEscape();
      expect(question).not.toHaveAttribute("open");
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(isOpen()).toBe(true);
    });

    it("puts the title back, offers the typed one again, and closes only when pressed again", async () => {
      await openReport(url);
      await click("Weekly report");
      const input = screen.getByDisplayValue("Weekly report");
      await userEvent.clear(input);
      await userEvent.type(input, "Monthly report");
      pressEscape();
      expect(button("Weekly report")).toHaveFocus();
      expect(server.writes).toEqual([]);

      await click("Restore");
      expect(screen.getByDisplayValue("Monthly report")).toHaveFocus();
      pressEscape();
      pressEscape();
      await expectClosed();
    });

    it("says a typed description was discarded, and gives it back", async () => {
      await openReport(url);
      await click("Edit description");
      await userEvent.type(screen.getByDisplayValue("Numbers for Monday"), " and Friday");
      pressEscape();
      expect(isOpen()).toBe(true);
      expect(button("Edit description")).toHaveTextContent("Numbers for Monday");
      await click("Restore");
      expect(screen.getByDisplayValue("Numbers for Monday and Friday")).toBeInTheDocument();
    });

    it("closes only the window opened from a picker, then the picker, then the task", async () => {
      await openReport(url);
      await click("Labels");
      await click("Manage labels");
      const labelsWindow = screen.getByText("Manage Labels").closest("dialog");
      expect(labelsWindow).toHaveAttribute("open");
      screen.getByText("Done", { selector: "dialog button" }).focus();

      pressEscape();
      expect(labelsWindow).not.toHaveAttribute("open");
      await new Promise((resolve) => setTimeout(resolve, 250));
      const picker = screen.getByText("Manage labels");
      expect(screen.getByLabelText("Close task")).toBeInTheDocument();

      picker.focus();
      pressEscape();
      await waitFor(() => expect(picker).not.toBeInTheDocument());
      expect(isOpen()).toBe(true);

      pressEscape();
      await expectClosed();
    });

    it("says nothing about a description that was opened and not changed", async () => {
      await openReport(url);
      await click("Edit description");
      pressEscape();
      expect(isOpen()).toBe(true);
      expect(screen.queryByText("Restore")).not.toBeInTheDocument();
    });

    it("puts a half-typed date back without saving or closing", async () => {
      await openReport(url);
      const due = screen.getByLabelText("Due date");
      due.focus();
      fireEvent.keyDown(due, { key: "1" });
      fireEvent.change(due, { target: { value: "2026-03-01" } });
      pressEscape();
      expect(due).toHaveValue("2026-03-08");
      expect(isOpen()).toBe(true);
      expect(server.writes).toEqual([]);
    });

    it("leaves a comment being written first, and keeps its text for the next visit", async () => {
      await openReport(url);
      const box = () => screen.getByPlaceholderText(/Write a comment/);
      await userEvent.type(box(), "Not sure about");
      pressEscape();
      expect(isOpen()).toBe(true);
      expect(box()).not.toHaveFocus();
      pressEscape();
      await expectClosed();

      show("report");
      expect(await screen.findByDisplayValue("Not sure about")).toBe(box());
    });
  });

  it("returns focus to what opened it", async () => {
    await openReport(url);
    button("Delete task").focus();
    pressEscape();
    await expectClosed();
    await waitFor(() => expect(screen.getByText("Open report")).toHaveFocus());
  });

  it.each([
    ["is gone", (element: HTMLElement) => element.remove()],
    ["can no longer take focus", (element: HTMLElement) => element.setAttribute("disabled", "")],
  ])("returns focus to what opened it when what was used in between %s", async (_, end) => {
    await openReport(url);
    const passing = document.body.appendChild(document.createElement("button"));
    passing.focus();
    end(passing);
    act(() => screen.getByRole("button", { name: "Delete task" }).focus());
    pressEscape();
    await expectClosed();
    await waitFor(() => expect(screen.getByText("Open report")).toHaveFocus());
    passing.remove();
  });

  it("is named after its task, and takes focus when it opens", async () => {
    await openReport(url);
    const role = url === "/my-tasks" ? "dialog" : "complementary";
    expect(screen.getByRole(role, { name: "Weekly report" })).toHaveFocus();
  });

  it("saves a typed due date once, when the person leaves the field", async () => {
    await openReport(url);
    const due = screen.getByLabelText("Due date");
    due.focus();
    for (const value of ["2026-03-01", "2026-03-15", "0002-03-15", "2027-03-15"]) {
      fireEvent.keyDown(due, { key: "1" });
      fireEvent.change(due, { target: { value } });
    }
    expect(server.writes).toEqual([]);
    act(() => due.blur());
    expect(due).toHaveValue("2027-03-15");
    expect(await write()).toMatchObject({ body: { dueDate: "2027-03-15" } });
    await userEvent.tab();
    expect(server.writes).toHaveLength(1);
  });

  it("says a finished task is completed and what pressing the button does", async () => {
    server.tasks["task-1"] = { ...REPORT, completed: true, taskGroupId: "done" };
    await openReport(url);
    await click("Completed, mark incomplete");
    expect(await write()).toMatchObject({ path: "/api/tasks/task-1/uncomplete" });
    expect(button("Mark complete")).toBeInTheDocument();
  });

  it("completes a task moved to Done, and says when that made the next occurrence", async () => {
    await openReport(url);
    await click("To Do");
    await click("Done");
    expect(await write()).toMatchObject({
      path: "/api/tasks/task-1/move",
      body: { taskGroupId: "done" },
    });
    await waitFor(() => expect(button("Completed, mark incomplete")).toBeInTheDocument());

    const task = { ...REPORT, completed: true, taskGroupId: "done" };
    await answerWrite(200, { task, nextRecurringTask: { ...REPORT, id: "task-3" } });
    expect(await screen.findByText("Next occurrence created")).toBeInTheDocument();
  });

  it("closes and deletes the task once confirmed", async () => {
    await openReport(url);
    await click("Delete task");
    await click("Delete");
    await expectClosed();
    expect(await write()).toMatchObject({ method: "DELETE", path: "/api/tasks/task-1" });
  });

  describe("closed with a field still being typed in", () => {
    const startSubtask = async () => {
      await userEvent.dblClick(screen.getByText("Collect numbers"));
      return screen.getByLabelText("Subtask title");
    };
    const startTitle = async () => {
      await click("Weekly report");
      return screen.getByLabelText("Task title");
    };

    it.each([
      ["title", startTitle, "Monthly report", { title: "Monthly report" }],
      ["subtask name", startSubtask, "Collect totals", { title: "Collect totals" }],
      ["cost", () => screen.getByLabelText("Cost"), "12.5", { cost: 1250 }],
    ])("saves a %s once", async (_name, start, text, body) => {
      await openReport(url);
      await retype(await start(), text);
      await closeWithoutBlur();
      expect(await write()).toMatchObject({ method: "PATCH", body });
      expect(server.writes).toHaveLength(1);
    });

    it("saves a date once", async () => {
      await openReport(url);
      const due = screen.getByLabelText("Due date");
      due.focus();
      fireEvent.keyDown(due, { key: "1" });
      fireEvent.change(due, { target: { value: "2026-03-15" } });
      await closeWithoutBlur();
      expect(await write()).toMatchObject({ body: { dueDate: "2026-03-15" } });
      expect(server.writes).toHaveLength(1);
    });

    it("saves the end of a repeat being typed in its picker", async () => {
      server.tasks["task-1"] = { ...REPORT, recurrenceRule: { frequency: "daily", interval: 1 } };
      await openReport(url);
      await click(/Every day|Daily/i);
      const end = screen.getByLabelText("End date");
      end.focus();
      fireEvent.keyDown(end, { key: "1" });
      fireEvent.change(end, { target: { value: "2026-06-01" } });
      await closeWithoutBlur();
      expect(await write()).toMatchObject({
        body: { recurrenceRule: { frequency: "daily", endDate: "2026-06-01" } },
      });
      expect(server.writes).toHaveLength(1);
    });

    it("keeps a cost it can't read, and says so on the next visit", async () => {
      await openReport(url);
      await retype(screen.getByLabelText("Cost"), "12e");
      await closeWithoutBlur();
      await reopenReport();
      expect(screen.getByLabelText("Cost")).toHaveValue("12e");
      expect(screen.getByRole("alert")).toHaveTextContent(/Enter an amount/);
      expect(server.writes).toEqual([]);
    });

    it("keeps a day it can't save, and says why on the next visit", async () => {
      server.tasks["task-1"] = { ...REPORT, startDate: "2026-03-05T00:00:00.000Z" };
      await openReport(url);
      const due = () => screen.getByLabelText("Due date");
      due().focus();
      fireEvent.keyDown(due(), { key: "1" });
      fireEvent.change(due(), { target: { value: "2026-03-01" } });
      await closeWithoutBlur();
      await reopenReport();
      expect(due()).toHaveValue("2026-03-01");
      expect(screen.getByRole("alert")).toHaveTextContent("Choose Mar 5, 2026 or later");
      expect(server.writes).toEqual([]);
    });

    it("doesn't take a half-typed date for a cleared one", async () => {
      await openReport(url);
      const due = screen.getByLabelText("Due date");
      due.focus();
      fireEvent.keyDown(due, { key: "Backspace" });
      fireEvent.change(due, { target: { value: "" } });
      Object.defineProperty(due, "validity", { value: { badInput: true } });
      await closeWithoutBlur();
      await reopenReport();
      expect(screen.getByLabelText("Due date")).toHaveValue("2026-03-08");
      await closeWithoutBlur();
      expect(server.writes).toEqual([]);
    });

    it("sends nothing when nothing was changed", async () => {
      await openReport(url);
      await startTitle();
      await teammateChanges({ title: "Their title" });
      await closeWithoutBlur();
      expect(server.writes).toEqual([]);
    });
  });

  it.each(["12e", "-", "-5", "1.2.3", "ten"])(
    "saves nothing for a cost of “%s”, and says what is wrong",
    async (text) => {
      server.tasks["task-1"] = { ...REPORT, cost: 4000 };
      await openReport(url);
      const cost = screen.getByLabelText("Cost");
      await retype(cost, text);
      await userEvent.tab();
      expect(server.writes).toEqual([]);
      expect(cost).toHaveValue(text);
      expect(cost).toBeInvalid();
      expect(cost).toHaveAccessibleDescription("Enter an amount like 12.50, or clear it");

      cost.focus();
      pressEscape();
      expect(cost).toHaveValue("40.00");
      expect(cost).toBeValid();
      expect(isOpen()).toBe(true);
    }
  );

  it("saves an emptied cost as no cost", async () => {
    server.tasks["task-1"] = { ...REPORT, cost: 4000 };
    await openReport(url);
    await userEvent.clear(screen.getByLabelText("Cost"));
    await userEvent.tab();
    expect(await write()).toMatchObject({ body: { cost: null } });
  });

  describe("signing out", () => {
    it("forgets unsent text, for the same person too", async () => {
      await openReport(url);
      await userEvent.type(screen.getByPlaceholderText(/Write a comment/), "Private thought");
      await click("Edit description");
      await userEvent.type(screen.getByDisplayValue("Numbers for Monday"), " and Friday");
      await closeWithoutBlur();
      act(forgetTaskDrafts);

      await reopenReport();
      expect(screen.getByPlaceholderText(/Write a comment/)).toHaveValue("");
      expect(button("Edit description")).toBeInTheDocument();
    });

    it("sends nothing from a field that was still open", async () => {
      await openReport(url);
      await click("Weekly report");
      await retype(screen.getByLabelText("Task title"), "Private title");
      act(forgetTaskDrafts);
      await closeWithoutBlur();
      expect(server.writes).toEqual([]);
    });

    it("doesn't bring back a comment refused afterwards", async () => {
      await openReport(url);
      await userEvent.type(screen.getByPlaceholderText(/Write a comment/), "Private thought");
      await click("Comment");
      await closeWithoutBlur();
      act(forgetTaskDrafts);
      await answerWrite(401, { error: "Signed out" });

      await reopenReport();
      expect(screen.getByPlaceholderText(/Write a comment/)).toHaveValue("");
    });

    it("doesn't offer a copy of a description refused afterwards", async () => {
      await openReport(url);
      await click("Edit description");
      await userEvent.type(screen.getByDisplayValue("Numbers for Monday"), " and Friday");
      await click("Save");
      act(forgetTaskDrafts);
      await closeWithoutBlur();
      await answerWrite(409, {
        error: "Changed",
        code: WRITE_ERROR_CODES.descriptionConflict,
        task: { ...REPORT, description: "Theirs" },
      });
      expect(screen.queryByText("Copy my version")).not.toBeInTheDocument();
    });
  });

  describe("refused text stays with its task", () => {
    it("a comment, after switching to another task", async () => {
      await openReport(url);
      await userEvent.type(screen.getByPlaceholderText(/Write a comment/), "Wrong total");
      await click("Comment");
      show("invoice");
      await screen.findByText("Send invoice");
      await answerWrite(403, { error: "Comments are closed" });

      expect(screen.getByPlaceholderText(/Write a comment/)).toHaveValue("");
      show("report");
      expect(await screen.findByDisplayValue("Wrong total")).toBeInTheDocument();
    });

    it("a comment, after closing the task", async () => {
      await openReport(url);
      await userEvent.type(screen.getByPlaceholderText(/Write a comment/), "Wrong total");
      await click("Comment");
      fireEvent.click(screen.getByText("Close from outside"));
      await expectClosed();
      await answerWrite(403, { error: "Comments are closed" });

      show("report");
      expect(await screen.findByDisplayValue("Wrong total")).toBeInTheDocument();
    });

    it("an edited comment", async () => {
      await openReport(url);
      await click("Edit comment");
      const editor = screen.getByDisplayValue("Looks good");
      await userEvent.type(editor, ", mostly");
      await click("Save comment");
      expect(screen.queryByDisplayValue("Looks good, mostly")).not.toBeInTheDocument();
      await answerWrite(403, { error: "Too late" });
      expect(await screen.findByDisplayValue("Looks good, mostly")).toBeInTheDocument();
    });

    it("a new subtask", async () => {
      await openReport(url);
      await userEvent.type(screen.getByPlaceholderText("+ Add subtask"), "Check totals{Enter}");
      show("invoice");
      await screen.findByText("Send invoice");
      await answerWrite(403, { error: "No" });
      expect(screen.getByPlaceholderText("+ Add subtask")).toHaveValue("");
      show("report");
      expect(await screen.findByDisplayValue("Check totals")).toBeInTheDocument();
    });
  });

  describe("text longer than the server takes", () => {
    const paste = (field: HTMLElement, text: string) =>
      fireEvent.change(field, { target: { value: text } });
    const LONG_TEXT = "x".repeat(5001);
    const LONG_TITLE = "x".repeat(201);

    it("a description stays in the editor, offline too", async () => {
      await openReport(url);
      act(() => onlineManager.setOnline(false));
      await click("Edit description");
      paste(screen.getByDisplayValue("Numbers for Monday"), LONG_TEXT);
      await click("Save");
      expect(await screen.findByText(/Description can be 5,000 characters/)).toBeInTheDocument();
      expect(screen.getByDisplayValue(LONG_TEXT)).toBeInTheDocument();
    });

    it("a comment stays in its box", async () => {
      await openReport(url);
      paste(screen.getByPlaceholderText(/Write a comment/), LONG_TEXT);
      await click("Comment");
      expect(await screen.findByText(/Comment can be 5,000 characters/)).toBeInTheDocument();
      expect(screen.getByDisplayValue(LONG_TEXT)).toBeInTheDocument();
      expect(server.writes).toEqual([]);
    });

    it("a new subtask stays in its box", async () => {
      await openReport(url);
      paste(screen.getByPlaceholderText("+ Add subtask"), LONG_TITLE);
      await userEvent.type(screen.getByPlaceholderText("+ Add subtask"), "{Enter}");
      expect(await screen.findByText(/Title can be 200 characters/)).toBeInTheDocument();
      expect(screen.getByDisplayValue(LONG_TITLE)).toBeInTheDocument();
      expect(server.writes).toEqual([]);
    });

    it.each([
      ["title", "Task title", () => click("Weekly report")],
      [
        "subtask name",
        "Subtask title",
        () => userEvent.dblClick(screen.getByText("Collect numbers")),
      ],
    ])("a %s stays, with the reason beside it", async (_name, label, start) => {
      await openReport(url);
      await start();
      const field = screen.getByLabelText(label);
      paste(field, LONG_TITLE);
      await userEvent.type(field, "{Enter}");
      expect(screen.getByLabelText(label)).toHaveValue(LONG_TITLE);
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
        "Title can be 200 characters at most. This one is 201."
      );
      expect(server.writes).toEqual([]);

      await retype(screen.getByLabelText(label), "Shorter{Enter}");
      expect(await write()).toMatchObject({ body: { title: "Shorter" } });
    });
  });

  it("brings a description being written back after a look at another task", async () => {
    await openReport(url);
    await click("Edit description");
    await userEvent.type(screen.getByDisplayValue("Numbers for Monday"), " and Friday");
    show("invoice");
    await screen.findByText("Send invoice");
    expect(screen.queryByDisplayValue(/Numbers for Monday/)).not.toBeInTheDocument();
    show("report");
    expect(await screen.findByDisplayValue("Numbers for Monday and Friday")).toBeInTheDocument();
  });

  it("shows a teammate's changes without disturbing what is being typed", async () => {
    await openReport(url);
    await click("Weekly report");
    const input = screen.getByDisplayValue("Weekly report");
    await userEvent.type(input, "!");
    await teammateChanges({ title: "Their title", description: "Theirs", priority: "high" });
    expect(screen.getByText("Theirs")).toBeInTheDocument();
    expect(button("High")).toBeInTheDocument();
    expect(input).toHaveValue("Weekly report!");

    await teammateChanges({ description: "Theirs again" });
    expect(screen.getByText("Theirs again")).toBeInTheDocument();
  });

  it("keeps a new title on screen until the server has answered", async () => {
    await openReport(url);
    await click("Weekly report");
    await userEvent.type(screen.getByDisplayValue("Weekly report"), "!{Enter}");
    expect(await write()).toMatchObject({ body: { title: "Weekly report!" } });
    expect(button("Weekly report!")).toHaveFocus();
    await answerWrite(200, { task: { ...REPORT, title: "Weekly report!" } });
    expect(button("Weekly report!")).toBeInTheDocument();
  });

  describe("saving a description a teammate changed meanwhile", () => {
    const CONFLICT = {
      error: "The description changed since this edit was made",
      code: WRITE_ERROR_CODES.descriptionConflict,
      task: { ...REPORT, description: "Theirs" },
    };

    async function saveOverTheirs() {
      await openReport(url);
      await click("Edit description");
      const editor = screen.getByDisplayValue("Numbers for Monday");
      await userEvent.clear(editor);
      await userEvent.type(editor, "Mine");
      await teammateChanges({ description: "Theirs" });
      await click("Preview");
      await click("Save");
      expect(await write()).toMatchObject({
        body: { description: "Mine", descriptionBase: "Numbers for Monday" },
      });
      await answerWrite(409, CONFLICT);
    }

    it("still counts as a conflict after the edit was discarded and restored", async () => {
      await openReport(url);
      await click("Edit description");
      await retype(screen.getByDisplayValue("Numbers for Monday"), "Mine");
      pressEscape();
      await teammateChanges({ description: "Theirs" });
      await click("Restore");
      await click("Save");
      expect(await write()).toMatchObject({
        body: { description: "Mine", descriptionBase: "Numbers for Monday" },
      });
      await answerWrite(409, CONFLICT);
      expect(screen.getByText(/Someone else changed this description/)).toBeInTheDocument();
      expect(screen.getByDisplayValue("Mine")).toBeInTheDocument();
    });

    it("keeps the text, offers to copy it, and replaces theirs only on a second save", async () => {
      await saveOverTheirs();
      expect(screen.getByText(/Someone else changed this description/)).toBeInTheDocument();
      expect(screen.getByText("Copy my version")).toBeInTheDocument();
      await click("Save");
      expect(await write(1)).toMatchObject({
        body: { description: "Mine", descriptionBase: "Theirs" },
      });
    });
  });

  it("says a task never opened here isn't available offline", async () => {
    onlineManager.setOnline(false);
    renderAt(url);
    show("report");
    expect(await screen.findByText(/This task hasn’t been opened on this device/)).toBeTruthy();
    pressEscape();
    await expectClosed();
  });

  it("shows a task opened before while offline, and keeps a change to it", async () => {
    await openReport(url);
    pressEscape();
    await expectClosed();
    act(() => onlineManager.setOnline(false));
    show("report");
    await click("Mark complete");
    expect(button("Completed, mark incomplete")).toBeInTheDocument();
  });

  it("offers another try when the task can't be loaded", async () => {
    const working = globalThis.fetch;
    vi.stubGlobal("fetch", () => Promise.resolve(respond(500, { error: "Down" })));
    renderAt(url);
    show("report");
    const retry = await screen.findByRole("button", { name: "Retry" });
    vi.stubGlobal("fetch", working);
    await userEvent.click(retry);
    expect(await screen.findByText("Numbers for Monday")).toBeInTheDocument();
  });
});

describe("a role that didn't load", () => {
  const NOTICE = /Your role in this project didn’t load/;

  beforeEach(() => {
    viewer.workspaceRole = "member";
    server.rosterStatus = 500;
  });

  it("is said in a dialog opened outside the project, and Retry brings editing back", async () => {
    await openReport("/my-tasks");
    await screen.findByText(NOTICE);
    expect(button("Mark complete")).toBeDisabled();

    server.rosterStatus = 200;
    await click("Retry");
    await waitFor(() => expect(button("Mark complete")).toBeEnabled());
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it.each(["/projects/proj-1/dashboard", "/board/proj-1"])(
    "is left to the project page around it at %s",
    async (url) => {
      await openReport(url);
      await waitFor(() =>
        expect(qc.getQueryState(projectMembersQuery("proj-1").queryKey)?.status).toBe("error")
      );
      expect(button("Mark complete")).toBeDisabled();
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    }
  );
});
