/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createTestD1WithR2,
  documentedApi,
  fakeAuth,
  fakeCoverPngFile,
  itRepliesAsDeclared,
  makeTestUser,
  requestFor,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
} from "../../test-utils";
import uploadRoutes from "./uploads.routes";

const OWNER = makeTestUser("owner", "Owner");
const HURRIED = makeTestUser("hurried", "Hurried");
const PDF = { purpose: "task-attachment", userId: "owner", filename: "report.pdf" };
const UNTYPED = { purpose: "avatar", userId: "owner", filename: "untyped" };
const keyOf = (file: typeof PDF) => Object.values(file).join("/");

type Sender = "owner" | "hurried" | "withFullStorage";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const { d1, storage, ...db } = await createTestD1WithR2();
  dispose = db.dispose;
  await seedUser(d1, OWNER);
  await seedUser(d1, HURRIED);
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  const projectId = await seedProject(d1, workspaceId);
  const taskId = await seedTask(d1, projectId, await seedTaskGroup(d1, projectId));

  await storage.put(keyOf(UNTYPED), "bytes");
  await storage.put(keyOf(PDF), "%PDF-1.7", {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { filename: 'Q1 "report".pdf' },
  });
  const uploadRow = d1.prepare(
    "INSERT INTO upload (id, userId, key, filename, mimeType, size, purpose, createdAt) VALUES (?, ?, ?, ?, ?, 8, ?, 0)"
  );
  await d1.batch([
    uploadRow.bind("pdf", OWNER.id, keyOf(PDF), "report.pdf", "application/pdf", PDF.purpose),
    uploadRow.bind("mine", OWNER.id, "task-cover/owner/a", "a.png", "image/png", "task-cover"),
    d1
      .prepare("INSERT INTO task_attachment (id, taskId, uploadId, createdAt) VALUES (?, ?, ?, 0)")
      .bind("attached", taskId, "pdf"),
  ]);

  const fullStorage = { put: () => Promise.reject(new Error("R2 is full")) };
  const as = (user: typeof OWNER, STORAGE: object) =>
    documentedApi(uploadRoutes, fakeAuth(d1, user, { env: { STORAGE } }));
  send.owner = as(OWNER, storage);
  send.hurried = as(HURRIED, storage);
  send.withFullStorage = as(OWNER, fullStorage);
});

afterAll(async () => {
  await dispose();
});

const formWith = (file: File) => {
  const form = new FormData();
  form.set("file", file);
  return form;
};

const AVATAR = "PUT /users/me/avatar";
const SERVE = "GET /uploads/{purpose}/{userId}/{filename}";

describe("upload replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: uploadRoutes,
    send,
    cases: [
      [
        `${AVATAR} 200`,
        "for a PNG",
        () => ({ body: formWith(fakeCoverPngFile()) }),
        { upload: { filename: "cover.png", mimeType: "image/png", size: 10 } },
      ],
      [
        `${AVATAR} 400`,
        "for a file that isn't what it says",
        () => ({ body: formWith(new File(["<html>"], "a.png", { type: "image/png" })) }),
        { error: "File content does not match its declared type" },
      ],
      [
        `${AVATAR} 500`,
        "when storage refuses the file",
        () => ({ as: "withFullStorage", body: formWith(fakeCoverPngFile()) }),
        { error: "Failed to upload file" },
      ],
      [`${SERVE} 200`, "for a PDF on a task", () => ({ params: PDF })],
      [
        "DELETE /uploads/{id} 200",
        "for its owner",
        () => ({ params: { id: "mine" } }),
        { ok: true },
      ],
    ],
    limits: {
      as: "hurried",
      params: { ...UNTYPED, filename: "gone.png" },
      shared: [
        [[`${AVATAR} 429`], 10],
        [[`${SERVE} 429`], 100],
      ],
    },
  });

  it("serves a task's file as a private download and an avatar inline and public", async () => {
    const served = async (params: typeof PDF) =>
      (await send.owner(requestFor(SERVE, { params }))).response.headers;
    const pdf = await served(PDF);
    expect(pdf.get("Content-Type")).toBe("application/pdf");
    expect(pdf.get("Content-Disposition")).toBe('attachment; filename="Q1 _report_.pdf"');
    expect(pdf.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    const avatar = await served(UNTYPED);
    expect(avatar.get("Content-Type")).toBe("application/octet-stream");
    expect(avatar.get("Content-Disposition")).toBeNull();
    expect(avatar.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });
});
