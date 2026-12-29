import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { useLabels } from "@/web/hooks/use-labels";
import { ApiError } from "@/web/lib/api/client";
import { sendWrites } from "@/web/lib/offline/send-write";
import { projectLabelsQuery, projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { labelFixture, taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { LabelManagementDialog } from "./LabelManagementDialog";

const server = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api: server,
}));
vi.mock("@/web/lib/offline/send-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/web/lib/offline/send-write")>();
  return { ...actual, sendWrites: vi.fn(actual.sendWrites) };
});
vi.mock("@/web/contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({ workspace: { id: "ws-1", slug: "acme" } }),
}));
vi.mock("@/web/components/ui/ToastContext", () => ({ useToast: () => ({ toast }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const P = "proj-1";
const LABELS = projectLabelsQuery(P).queryKey;
const LIST = projectTasksQuery(P).queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const bug = labelFixture({ id: "l-bug", name: "Bug", taskCount: 1 });
const docs = labelFixture({ id: "l-docs", name: "Docs", taskCount: 0 });
const labels = [{ id: bug.id, name: bug.name, color: bug.color }];

function renderDialog() {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(LABELS, { labels: [bug, docs] });
  qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1", labels })] });
  qc.setQueryData(DETAIL, { task: taskDetailFixture({ id: "t-1", labels }) });
  function Manager() {
    const { data } = useLabels(P);
    return (
      <LabelManagementDialog open onClose={() => {}} projectId={P} labels={data?.labels ?? []} />
    );
  }
  render(
    <QueryClientProvider client={qc}>
      <Manager />
    </QueryClientProvider>
  );
  return {
    user: userEvent.setup(),
    firstColor: () => qc.getQueryData(LABELS)?.labels[0].color,
    embedded: () => ({
      card: qc.getQueryData(LIST)?.tasks[0].labels?.map(({ name }) => name),
      panel: qc.getQueryData(DETAIL)?.task.labels?.map(({ name }) => name),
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

const listed = () => screen.getAllByTitle("Click to edit").map((name) => name.textContent);
const newName = () => screen.getByPlaceholderText("New label name…");
const add = () => screen.getByRole("button", { name: "Add" });

async function rename(user: UserEvent, from: string, to: string) {
  await user.click(screen.getByRole("button", { name: from }));
  const input = screen.getByDisplayValue(from);
  await user.clear(input);
  await user.type(input, `${to}{Enter}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of Object.values(server)) method.mockReset();
  server.get.mockReturnValue(new Promise(() => {}));
});

describe("adding a label", () => {
  it("lists it at once, then clears the name and returns to it once the server accepts", async () => {
    const answer = heldAnswer();
    server.post.mockReturnValue(answer.promise);
    const { user } = renderDialog();

    await user.type(newName(), " Chore {Enter}");

    expect(listed()).toEqual(["Bug", "Docs", "Chore"]);
    expect(add()).toBeDisabled();
    const [path, body] = server.post.mock.calls[0] as [string, { id: string; name: string }];
    expect(path).toBe("/api/projects/proj-1/labels");
    expect(body).toMatchObject({ name: "Chore" });

    answer.resolve({ label: { ...labelFixture({ id: body.id, name: body.name }) } });
    await waitFor(() => expect(newName()).toHaveValue(""));
    expect(newName()).toHaveFocus();
    expect(listed()).toEqual(["Bug", "Docs", "Chore"]);
  });

  it("adds a name once however often Enter is pressed before the answer", async () => {
    server.post.mockReturnValue(new Promise(() => {}));
    const { user } = renderDialog();

    await user.type(newName(), "Chore{Enter}{Enter}");

    expect(server.post).toHaveBeenCalledTimes(1);
  });

  it("keeps the typed name when refused, and says why once", async () => {
    server.post.mockRejectedValue(new ApiError(409, "A label with this name already exists"));
    const { user } = renderDialog();

    await user.type(newName(), "Bug{Enter}");

    await waitFor(() => expect(add()).toBeEnabled());
    expect(newName()).toHaveValue("Bug");
    expect(listed()).toEqual(["Bug", "Docs"]);
    expect(toast.mock.calls).toEqual([
      ["A label with this name already exists", { variant: "error" }],
    ]);
  });

  it("clears the name when the label is stored for later", async () => {
    vi.mocked(sendWrites).mockReturnValueOnce([Promise.resolve({ status: "queued" })]);
    const { user } = renderDialog();

    await user.type(newName(), "Chore{Enter}");

    await waitFor(() => expect(newName()).toHaveValue(""));
    expect(listed()).toEqual(["Bug", "Docs", "Chore"]);
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("renaming a label", () => {
  it("renames it on every task, and a refusal undoes only the name and says why once", async () => {
    const answer = heldAnswer();
    server.patch.mockReturnValueOnce(answer.promise).mockReturnValueOnce(new Promise(() => {}));
    const { user, embedded, firstColor } = renderDialog();

    await rename(user, "Bug", "Defect");
    expect(server.patch).toHaveBeenCalledWith("/api/projects/proj-1/labels/l-bug", {
      name: "Defect",
    });
    expect(listed()).toEqual(["Defect", "Docs"]);
    expect(embedded()).toEqual({ card: ["Defect"], panel: ["Defect"] });

    await user.click(screen.getAllByRole("button", { name: "Change color" })[0]);
    await user.click(screen.getByRole("button", { name: "Select color #22c55e" }));
    answer.reject(new ApiError(409, "A label with this name already exists"));

    await waitFor(() => expect(listed()).toEqual(["Bug", "Docs"]));
    expect(embedded()).toEqual({ card: ["Bug"], panel: ["Bug"] });
    expect(firstColor()).toBe("#22c55e");
    expect(toast.mock.calls).toEqual([
      ["A label with this name already exists", { variant: "error" }],
    ]);
  });

  it("doesn't send a refused name again when the next edit changes nothing", async () => {
    server.patch.mockRejectedValue(new ApiError(409, "Taken"));
    const { user } = renderDialog();
    await rename(user, "Bug", "Docs");
    await waitFor(() => expect(listed()).toEqual(["Bug", "Docs"]));

    await user.click(screen.getByRole("button", { name: "Bug" }));
    expect(screen.getByDisplayValue("Bug")).toHaveFocus();
    await user.tab();

    expect(server.patch).toHaveBeenCalledTimes(1);
  });
});

describe("deleting a label", () => {
  async function confirmDelete(user: UserEvent) {
    await user.click(screen.getByRole("button", { name: "Delete label Bug" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
  }

  it("takes it off every task and closes the question once the server accepts", async () => {
    const answer = heldAnswer();
    server.delete.mockReturnValue(answer.promise);
    const { user, embedded } = renderDialog();

    await confirmDelete(user);

    expect(server.delete).toHaveBeenCalledWith("/api/projects/proj-1/labels/l-bug");
    expect(listed()).toEqual(["Docs"]);
    expect(embedded()).toEqual({ card: [], panel: [] });
    expect(screen.getByRole("button", { name: "Deleting..." })).toBeDisabled();

    answer.resolve({ ok: true });
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  });

  it("puts it back everywhere when refused, keeps the question open and says why once", async () => {
    server.delete.mockRejectedValue(new ApiError(403, "Only admins can delete labels"));
    const { user, embedded } = renderDialog();

    await confirmDelete(user);

    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls).toEqual([["Only admins can delete labels", { variant: "error" }]]);
    expect(listed()).toEqual(["Bug", "Docs"]);
    expect(embedded()).toEqual({ card: ["Bug"], panel: ["Bug"] });
    const [, question] = screen.getAllByRole("dialog");
    expect(within(question).getByText("Delete label?")).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "Delete" })).toBeEnabled();
  });
});
