import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { ApiError } from "@/web/lib/api/client";
import { projectLabelsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { labelFixture, taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { TaskLabelPicker } from "./TaskLabelPicker";

const server = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: server,
}));
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ workspace: { id: "ws-1", slug: "acme" } }),
}));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub;

const P = "proj-1";
const LABELS = projectLabelsQuery(P).queryKey;
const LIST = projectTasksQuery(P).queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const bug = labelFixture({ id: "l-bug", name: "Bug", taskCount: 1 });
const docs = labelFixture({ id: "l-docs", name: "Docs", taskCount: 0 });
const labels = [{ id: bug.id, name: bug.name, color: bug.color }];
const task = taskDetailFixture({ id: "t-1", title: "Report", labels });

function renderPicker({ readOnly = false } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(LABELS, { labels: [bug, docs] });
  qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1", title: "Report", labels })] });
  qc.setQueryData(DETAIL, { task });
  function Panel() {
    const { data } = useQuery(taskQuery("t-1"));
    return data && <TaskLabelPicker task={data.task} readOnly={readOnly} />;
  }
  render(
    <QueryClientProvider client={qc}>
      <Panel />
    </QueryClientProvider>
  );
  return {
    embedded: () => ({
      card: qc.getQueryData(LIST)?.tasks[0].labels?.map(({ name }) => name),
      panel: qc.getQueryData(DETAIL)?.task.labels?.map(({ name }) => name),
      counts: qc.getQueryData(LABELS)?.labels.map(({ taskCount }) => taskCount),
    }),
  };
}

function heldAnswer() {
  let resolve!: (reply: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

async function openPicker() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Bug" }));
  const popover = within(await screen.findByRole("dialog"));
  return { user, option: (name: string) => popover.getByRole("button", { name }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of Object.values(server)) method.mockReset();
  server.get.mockReturnValue(new Promise(() => {}));
});

it("shows a new label on the card and in the panel at once, and takes no other change until it is answered", async () => {
  const answer = heldAnswer();
  server.post.mockReturnValue(answer.promise);
  const { embedded } = renderPicker();
  const { user, option } = await openPicker();

  await user.click(option("Docs"));

  expect(server.post).toHaveBeenCalledWith("/api/tasks/t-1/labels", { labelId: "l-docs" });
  expect(embedded()).toEqual({ card: ["Bug", "Docs"], panel: ["Bug", "Docs"], counts: [1, 1] });
  expect(option("Docs")).toBeDisabled();
  expect(option("Bug")).toBeDisabled();

  answer.resolve({ ok: true });
  await waitFor(() => expect(option("Docs")).toBeEnabled());
  expect(toast).not.toHaveBeenCalled();
});

it("puts a label back and says why once when taking it off is refused", async () => {
  const answer = heldAnswer();
  server.delete.mockReturnValue(answer.promise);
  const { embedded } = renderPicker();
  const { user, option } = await openPicker();

  await user.click(option("Bug"));

  expect(server.delete).toHaveBeenCalledWith("/api/tasks/t-1/labels/l-bug");
  expect(embedded()).toEqual({ card: [], panel: [], counts: [0, 0] });

  answer.reject(new ApiError(403, "You can't edit this task"));
  await waitFor(() => expect(option("Bug")).toBeEnabled());
  expect(embedded()).toEqual({ card: ["Bug"], panel: ["Bug"], counts: [1, 0] });
  expect(toast.mock.calls).toEqual([["You can't edit this task", { variant: "error" }]]);
});

it("shows a viewer the labels without a way to change them", () => {
  renderPicker({ readOnly: true });

  expect(screen.getByText("Bug")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
