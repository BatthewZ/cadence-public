import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import type { SavedView } from "@/shared/types/api";
import { ApiError } from "@/web/lib/api/client";
import { savedViewsQuery } from "@/web/lib/queries";

import { createSavedView, deleteSavedView, editSavedView, type SavedViewEdit } from "./saved-views";

const outbox = vi.hoisted(() => ({
  answers: [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
  sent: [] as { path: string; body: unknown; label: string }[],
}));

vi.mock("@/web/lib/offline/send-write", () => ({
  sendWrites: (requests: typeof outbox.sent) => {
    outbox.sent.push(...requests);
    return requests.map(
      () => new Promise((resolve, reject) => outbox.answers.push({ resolve, reject }))
    );
  },
}));

const VIEWS = savedViewsQuery("proj-1").queryKey;
const state = { tab: "board", params: { assignee: "me" } };
const viewFixture = (overrides: Partial<SavedView> = {}): SavedView => ({
  id: "v-1",
  projectId: "proj-1",
  creatorId: "user-1",
  name: "Mine",
  state,
  position: "a1",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});
const mine = viewFixture();
const urgent = viewFixture({ id: "v-2", name: "Urgent", position: "a2" });

let qc: QueryClient;

const views = () => qc.getQueryData(VIEWS)?.views;
const viewNames = () => views()?.map(({ name }) => name);
const nextAnswer = () => {
  const answer = outbox.answers.shift();
  if (!answer) throw new Error("Nothing was sent");
  return answer;
};
const accept = async (performing: Promise<unknown>, reply: unknown) => {
  nextAnswer().resolve({ status: "sent", data: reply });
  await performing;
};
const refuse = async (performing: Promise<unknown>) => {
  nextAnswer().reject(new ApiError(409, "Taken"));
  await performing;
};
const create = () =>
  createSavedView.perform(qc, [
    { projectId: "proj-1", creatorId: "user-1", id: "v-3", name: "Late", state },
  ]);
const edit = (fields: SavedViewEdit) => editSavedView.perform(qc, [{ view: mine, fields }]);
const remove = () => deleteSavedView.perform(qc, [{ view: mine }]);

beforeEach(() => {
  outbox.answers = [];
  outbox.sent = [];
  qc = new QueryClient();
  qc.setQueryData(VIEWS, { views: [mine, urgent] });
});

it("lists a new view last, then takes the server's copy", async () => {
  const creating = create();
  expect(viewNames()).toEqual(["Mine", "Urgent", "Late"]);
  const added = views()?.at(-1);
  expect(added && added.position > urgent.position).toBe(true);
  await accept(creating, { view: viewFixture({ id: "v-3", name: "Late", position: "a7" }) });
  expect(views()?.at(-1)?.position).toBe("a7");
});

it("a refused create removes the view", async () => {
  const creating = create();
  expect(views()).toHaveLength(3);
  await refuse(creating);
  expect(views()).toEqual([mine, urgent]);
});

it("a refused rename is undone", async () => {
  const renaming = edit({ name: "Urgent" });
  expect(viewNames()).toEqual(["Urgent", "Urgent"]);
  await refuse(renaming);
  expect(views()).toEqual([mine, urgent]);
});

it("a refused delete puts the view back in its place", async () => {
  const removing = remove();
  expect(viewNames()).toEqual(["Urgent"]);
  await refuse(removing);
  expect(views()).toEqual([mine, urgent]);
});

it("sends only the changed fields, named after the view", () => {
  void create();
  void edit({ name: "My bugs" });
  void edit({ state });
  void remove();
  expect(outbox.sent).toMatchObject([
    {
      path: "/api/projects/proj-1/views",
      body: { id: "v-3", name: "Late", state },
      label: "Save view “Late”",
    },
    {
      path: "/api/projects/proj-1/views/v-1",
      body: { name: "My bugs" },
      label: "Rename view to “My bugs”",
    },
    { body: { state }, label: "Update view “Mine”" },
    { path: "/api/projects/proj-1/views/v-1", label: "Delete view “Mine”" },
  ]);
});
