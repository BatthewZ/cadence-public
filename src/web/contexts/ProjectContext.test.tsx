import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { taskFixture } from "@/web/test-fixtures";

vi.mock("@/web/lib/api/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/web/lib/api/client")>("@/web/lib/api/client");
  return {
    ...actual,
    api: Object.assign(vi.fn(), {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    }),
  };
});

vi.mock("@/web/hooks/use-project-freshness", () => ({ useProjectFreshness: vi.fn() }));

import { api } from "@/web/lib/api/client";

import { ProjectProvider, useProject } from "./ProjectContext";

const mockGet = api.get as unknown as Mock<(url: string) => Promise<unknown>>;

const TASK = taskFixture({ id: "t-1", title: "Write report", taskGroupId: "g-1" });

function respond(url: string): Promise<unknown> {
  if (url === "/api/projects/p-1")
    return Promise.resolve({ project: { id: "p-1", name: "Launch", workspaceId: "ws-1" } });
  if (url === "/api/projects/p-1/tasks") return Promise.resolve({ tasks: [TASK] });
  if (url === "/api/projects/p-1/task-groups") return Promise.resolve({ taskGroups: [] });
  return Promise.resolve({ members: [] });
}

function TaskTitles() {
  return (
    <ul>
      {useProject().tasks.map((t) => (
        <li key={t.id}>{t.title}</li>
      ))}
    </ul>
  );
}

function renderProvider(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <ProjectProvider projectId="p-1">
        <TaskTitles />
      </ProjectProvider>
    </QueryClientProvider>
  );
}

let qc: QueryClient;

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockGet.mockImplementation(respond);
});

afterEach(() => {
  onlineManager.setOnline(true);
  qc.clear();
  vi.clearAllMocks();
});

describe("ProjectProvider offline", () => {
  it("says the project isn't on this device when it was never loaded and there's no connection", async () => {
    onlineManager.setOnline(false);
    renderProvider(qc);

    expect(await screen.findByText("You’re offline")).toBeTruthy();
    expect(screen.getByText(/This project hasn’t been opened on this device yet/)).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("renders the saved project offline when it was loaded before", async () => {
    qc.setQueryData(["projects", "p-1"], {
      project: { id: "p-1", name: "Launch", workspaceId: "ws-1" },
    });
    qc.setQueryData(["projects", "p-1", "tasks"], { tasks: [TASK] });
    onlineManager.setOnline(false);
    renderProvider(qc);

    expect(await screen.findByText("Write report")).toBeTruthy();
    expect(screen.queryByText("You’re offline")).toBeNull();
  });
});

describe("ProjectProvider members", () => {
  it("reports a failed members request and still shows the project", async () => {
    const failure = new Error("No members for you");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGet.mockImplementation((url) =>
      url === "/api/projects/p-1/members" ? Promise.reject(failure) : respond(url)
    );
    renderProvider(qc);

    expect(await screen.findByText("Write report")).toBeTruthy();
    await waitFor(() =>
      expect(logged).toHaveBeenCalledWith("Failed to load project members:", failure)
    );
    logged.mockRestore();
  });
});
