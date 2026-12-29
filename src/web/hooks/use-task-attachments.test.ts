import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { projectTasksQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import type { TaskInput } from "@/web/lib/writes/tasks";
import { taskFixture } from "@/web/test-fixtures";

import { type Attachment, deleteAttachment, uploadAttachments } from "./use-task-attachments";

const server = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/api/client", async (importOriginal) => {
  const waitForAnswer = () =>
    new Promise((resolve, reject) => server.answers.push({ resolve, reject }));
  return {
    ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
    api: { get: vi.fn(), post: waitForAnswer, delete: waitForAnswer },
  };
});

URL.createObjectURL = () => "blob:preview";
URL.revokeObjectURL = () => {};

const LIST = projectTasksQuery("proj-1").queryKey;
const ATTACHMENTS = queryKeys.tasks.attachments("t-1");
const attachment = (id: string): Attachment => ({
  id,
  uploadId: `upload-${id}`,
  filename: `${id}.pdf`,
  mimeType: "application/pdf",
  size: 1024,
  url: `/api/uploads/${id}`,
  uploaderName: "Ada",
  uploaderImage: null,
  createdAt: "2026-01-01T00:00:00.000Z",
});
const input: TaskInput = { task: taskFixture({ id: "t-1" }), workspaceId: "ws-1" };

let qc: QueryClient;

const attachments = () =>
  qc.getQueryData<{ attachments: Attachment[] }>(ATTACHMENTS)?.attachments ?? [];
const files = () => attachments().map(({ filename }) => filename);
const cardCount = () => qc.getQueryData(LIST)?.tasks[0].attachmentCount;
const upload = (names: string[], onRefused = vi.fn()) =>
  uploadAttachments(
    qc,
    input,
    names.map((name) => new File(["x"], name)),
    onRefused
  );
const nextAnswer = async () => {
  await vi.waitFor(() => expect(server.answers).not.toHaveLength(0));
  return server.answers.splice(0, 1)[0];
};

beforeEach(() => {
  server.answers = [];
  qc = new QueryClient();
  qc.setQueryData(LIST, { tasks: [taskFixture({ id: "t-1", attachmentCount: 2 })] });
  qc.setQueryData(ATTACHMENTS, { attachments: [attachment("a"), attachment("b")] });
});

describe("the attachment count on the card", () => {
  it("counts every file of several uploaded together, and takes back only a refused one", async () => {
    const onRefused = vi.fn();
    const uploading = upload(["c.pdf", "d.pdf", "e.pdf"], onRefused);

    const first = await nextAnswer();
    expect(cardCount()).toBe(3);
    first.resolve({ attachment: attachment("c") });
    const second = await nextAnswer();
    expect(cardCount()).toBe(4);
    second.reject(new Error("Too large"));
    const third = await nextAnswer();
    expect(cardCount()).toBe(4);
    expect(files()).toEqual(["a.pdf", "b.pdf", "c.pdf", "e.pdf"]);
    third.resolve({ attachment: attachment("e") });
    await uploading;

    expect(cardCount()).toBe(4);
    expect(attachments().map(({ id }) => id)).toEqual(["a", "b", "c", "e"]);
    expect(onRefused.mock.calls).toEqual([
      [expect.objectContaining({ name: "d.pdf" }), new Error("Too large")],
    ]);
  });

  it("reloads only after the last file, so a reload can't drop one still uploading", async () => {
    const isReloading = () => qc.getQueryState(ATTACHMENTS)?.isInvalidated;
    const uploading = upload(["c.pdf", "d.pdf"]);
    (await nextAnswer()).resolve({ attachment: attachment("c") });
    const last = await nextAnswer();
    expect(isReloading()).toBe(false);
    last.resolve({ attachment: attachment("d") });
    await uploading;
    expect(isReloading()).toBe(true);
  });

  it("goes down with a delete, and back up when that is refused", async () => {
    const deleting = deleteAttachment(qc, input, "a");
    expect(cardCount()).toBe(1);
    expect(files()).toEqual(["b.pdf"]);
    (await nextAnswer()).reject(new Error("No"));
    await expect(deleting).rejects.toThrow("No");
    expect(cardCount()).toBe(2);
    expect(files()).toEqual(["a.pdf", "b.pdf"]);
  });
});
