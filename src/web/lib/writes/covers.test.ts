import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import { ApiError } from "@/web/lib/api/client";
import { setAccountInUse } from "@/web/lib/offline/account";
import { projectTasksQuery, taskQuery } from "@/web/lib/queries";
import { taskDetailFixture, taskFixture } from "@/web/test-fixtures";

import { applyUnsplashCover, removeCover, uploadCover } from "./covers";
import { editTask, type TaskInput } from "./tasks";

const server = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
}));

vi.mock("@/web/lib/api/client", async (importOriginal) => {
  const waitForAnswer = () =>
    new Promise((resolve, reject) => server.answers.push({ resolve, reject }));
  return {
    ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
    api: { put: waitForAnswer, delete: waitForAnswer, patch: waitForAnswer },
  };
});

URL.createObjectURL = () => "blob:preview";
URL.revokeObjectURL = () => undefined;

const LIST = projectTasksQuery("proj-1").queryKey;
const DETAIL = taskQuery("t-1").queryKey;
const photo: UnsplashCoverPayload = {
  id: "photo-1",
  rawUrl: "https://images.unsplash.com/photo-1",
  url: "https://images.unsplash.com/photo-1?w=1080",
  thumbUrl: "https://images.unsplash.com/photo-1?w=200",
  blurHash: null,
  color: null,
  description: null,
  width: 4000,
  height: 3000,
  photoUrl: "https://unsplash.com/photos/photo-1",
  downloadLocation: "https://api.unsplash.com/photos/photo-1/download",
  user: { name: "Ada", username: "ada", profileUrl: "https://unsplash.com/@ada" },
};
const uploaded = { coverImageKey: "covers/1.png", coverUnsplash: null };
const task = taskFixture({ id: "t-1", title: "Report", ...uploaded });
const input: TaskInput = { task, workspaceId: "ws-1" };

let qc: QueryClient;

const covers = () =>
  [qc.getQueryData(LIST)?.tasks[0], qc.getQueryData(DETAIL)?.task].map((copy) => ({
    coverImageKey: copy?.coverImageKey,
    coverUnsplash: copy?.coverUnsplash,
  }));
const nextAnswer = async () => {
  await vi.waitFor(() => expect(server.answers).not.toHaveLength(0));
  return server.answers.splice(0, 1)[0];
};
const refusal = new ApiError(502, "No");

beforeEach(() => {
  server.answers = [];
  setAccountInUse(null);
  qc = new QueryClient();
  qc.setQueryData(LIST, { tasks: [task] });
  qc.setQueryData(DETAIL, { task: taskDetailFixture({ ...task, subtasks: [], ...uploaded }) });
});

const picture = new File(["x"], "team.png", { type: "image/png" });
const NONE = { coverImageKey: null, coverUnsplash: null };
const PHOTO = { coverImageKey: null, coverUnsplash: photo };

it.each([
  ["a photo", () => applyUnsplashCover(qc, input, photo), PHOTO],
  ["a removal", () => removeCover(qc, input), NONE],
  [
    "an upload",
    () => uploadCover(qc, input, picture),
    { coverImageKey: "blob:preview", coverUnsplash: null },
  ],
])(
  "%s shows on the card and in the panel, and a refusal undoes only that",
  async (_, change, shown) => {
    const changing = change();
    expect(covers()).toEqual([shown, shown]);
    const answer = await nextAnswer();
    void editTask.perform(qc, [{ ...input, fields: { title: "Annual report" } }]);

    answer.reject(refusal);
    await expect(changing).rejects.toBe(refusal);

    expect(covers()).toEqual([uploaded, uploaded]);
    expect(qc.getQueryData(LIST)?.tasks[0].title).toBe("Annual report");
    expect(qc.getQueryData(DETAIL)?.task.title).toBe("Annual report");
  }
);

it("goes back to the saved cover, not to a refused one, when two in a row are refused", async () => {
  const first = applyUnsplashCover(qc, input, photo);
  const second = removeCover(qc, input);
  (await nextAnswer()).reject(refusal);
  await expect(first).rejects.toBe(refusal);
  expect(covers()).toEqual([NONE, NONE]);

  (await nextAnswer()).reject(refusal);
  await expect(second).rejects.toBe(refusal);
  expect(covers()).toEqual([uploaded, uploaded]);
});

it("goes back to the one before it when that was saved meanwhile", async () => {
  const first = applyUnsplashCover(qc, input, photo);
  const second = removeCover(qc, input);
  (await nextAnswer()).resolve(PHOTO);
  await first;
  expect(covers()).toEqual([NONE, NONE]);

  (await nextAnswer()).reject(refusal);
  await expect(second).rejects.toBe(refusal);
  expect(covers()).toEqual([PHOTO, PHOTO]);
});

it("goes back to the stored picture, not its preview, when that was uploaded meanwhile", async () => {
  const first = uploadCover(qc, input, picture);
  const second = applyUnsplashCover(qc, input, photo);
  const stored = { coverImageKey: "covers/2.png", coverUnsplash: null };
  (await nextAnswer()).resolve(stored);
  await first;
  expect(covers()).toEqual([PHOTO, PHOTO]);

  (await nextAnswer()).reject(refusal);
  await expect(second).rejects.toBe(refusal);
  expect(covers()).toEqual([stored, stored]);
});

it("doesn't send a waiting change as an account that didn't make it", async () => {
  setAccountInUse("ada");
  const first = applyUnsplashCover(qc, input, photo);
  const second = removeCover(qc, input);
  const answer = await nextAnswer();
  setAccountInUse("bob");
  answer.resolve(PHOTO);
  await first;
  await expect(second).rejects.toMatchObject({ code: "account_mismatch" });
  expect(server.answers).toHaveLength(0);
});
