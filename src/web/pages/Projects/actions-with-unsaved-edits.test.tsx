import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImportIcsDialog } from "@/web/components/project/ImportIcsDialog";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { setReadBarrier } from "@/web/lib/offline/read-barrier";
import { activeOutbox, startOfflineRuntime, stopOfflineRuntime } from "@/web/lib/offline/runtime";
import { sendWrite } from "@/web/lib/offline/send-write";
import { DuplicateProjectDialog } from "@/web/pages/Projects/components/DuplicateProjectDialog";
import { GeneralTab } from "@/web/pages/ProjectSettings/components/GeneralTab";
import WorkspaceData from "@/web/pages/WorkspaceSettings/WorkspaceData";
import { taskGroupFixture } from "@/web/test-fixtures";

const toast = vi.hoisted(() => vi.fn((message: string) => message));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/web/contexts/ProjectContext", () => ({
  useProject: () => ({
    project: { id: "proj-1", workspaceId: "ws-1" },
    taskGroups: [taskGroupFixture({ id: "new-column", name: "New column" })],
    refetchTasks: vi.fn(),
  }),
}));
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ workspace: { id: "ws-1", name: "Solo", slug: "solo" } }),
}));
vi.mock("@/web/hooks/use-permissions", () => ({
  useWorkspacePermissions: () => ({ canManageWorkspace: true, isResolved: true }),
}));

const project: WorkspaceProject = {
  id: "proj-1",
  workspaceId: "ws-1",
  name: "Launch",
  description: null,
  status: "active",
  icon: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  memberCount: 1,
  taskGroupCount: 1,
};

const calendar = new File(
  [
    "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:1\nDTSTART;VALUE=DATE:20260310\n",
    "SUMMARY:Kick-off\nEND:VEVENT\nEND:VCALENDAR\n",
  ],
  "calendar.ics",
  { type: "text/calendar" }
);

const server = { answersEdits: true, received: [] as string[] };

function respond(path: string, init: RequestInit = {}): Promise<Response> {
  if (init.method === "PATCH" && !server.answersEdits) {
    return Promise.reject(new TypeError("Failed to fetch"));
  }
  if (init.method === "POST") server.received.push(path);
  return Promise.resolve(Response.json({ project: { id: "copy" }, created: 1, skipped: 0 }));
}

async function leaveAnEditWaiting() {
  server.answersEdits = false;
  const rename = { method: "PATCH", path: "/api/projects/proj-1", body: {}, label: "Rename" };
  await sendWrite({ ...rename, method: "PATCH" });
  await waitFor(() => expect(activeOutbox()?.getStatus().state).toBe("waiting"));
}

const show = (page: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>
  );

const button = (name: RegExp) => screen.findByRole("button", { name, hidden: true });

beforeEach(async () => {
  Object.assign(server, { answersEdits: true, received: [] });
  toast.mockClear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.stubGlobal("fetch", vi.fn(respond));
  globalThis.indexedDB = new IDBFactory();
  onlineManager.setOnline(true);
  await startOfflineRuntime("u1", new QueryClient());
});

afterEach(() => {
  stopOfflineRuntime();
  vi.unstubAllGlobals();
});

const said = () => [document.body.textContent, ...toast.mock.calls.map(([text]) => text)].join(" ");
const UNSAVED = "Your earlier changes haven't been saved yet";

describe.each([
  {
    action: "duplicating a project",
    sent: "/api/projects/proj-1/duplicate",
    press: async () => {
      show(
        <DuplicateProjectDialog
          duplicateTarget={project}
          onClose={vi.fn()}
          onDuplicated={vi.fn()}
        />
      );
      fireEvent.click(await button(/^Duplicate$/));
    },
  },
  {
    action: "importing a calendar",
    sent: "/api/projects/proj-1/tasks/import",
    press: async () => {
      show(<ImportIcsDialog open onClose={vi.fn()} />);
      const input = document.querySelector('input[type="file"]')!;
      fireEvent.change(input, { target: { files: [calendar] } });
      fireEvent.click(await button(/^Import 1 task$/));
    },
  },
])("$action", ({ sent, press }) => {
  it("is sent with nothing waiting", async () => {
    await press();
    await waitFor(() => expect(server.received).toEqual([sent]));
    expect(said()).not.toContain(UNSAVED);
  });

  it("isn't sent, and says why, while an earlier edit waits", async () => {
    await leaveAnEditWaiting();
    await press();
    await waitFor(() => expect(said()).toContain(UNSAVED));
    expect(server.received).toEqual([]);
  });
});

describe.each([
  {
    action: "exporting a project's tasks",
    name: /Export tasks/,
    page: <GeneralTab project={{ ...project, description: "" }} toast={toast} navigate={vi.fn()} />,
    url: "/api/projects/proj-1/export/csv",
  },
  {
    action: "exporting a workspace",
    name: /Download workspace/,
    page: <WorkspaceData />,
    url: "/api/workspaces/ws-1/export",
  },
])("$action", ({ name, page, url }) => {
  const downloaded = vi.fn();

  beforeEach(() => {
    downloaded.mockClear();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloaded(this.getAttribute("href"));
    });
  });

  afterEach(() => void vi.restoreAllMocks());

  it("waits for an edit being sent, then downloads once however often it is pressed", async () => {
    let editIsSaved = () => {};
    setReadBarrier(() => new Promise((resolve) => (editIsSaved = resolve)));
    show(page);
    const download = await button(name);
    fireEvent.click(download);
    await waitFor(() => expect(download).toHaveAttribute("aria-busy", "true"));
    fireEvent.click(download);
    expect(downloaded).not.toHaveBeenCalled();

    editIsSaved();
    await waitFor(() => expect(download).not.toHaveAttribute("aria-busy"));
    expect(downloaded).toHaveBeenCalledExactlyOnceWith(url);
    expect(said()).not.toContain(UNSAVED);
  });

  it("doesn't download, and says why, while an earlier edit waits", async () => {
    await leaveAnEditWaiting();
    show(page);
    fireEvent.click(await button(name));
    await waitFor(() => expect(said()).toContain(UNSAVED));
    expect(downloaded).not.toHaveBeenCalled();
  });
});
