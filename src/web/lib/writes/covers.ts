import type { QueryClient } from "@tanstack/react-query";
import type { z } from "zod";

import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import type {
  applyUnsplashCoverResponseSchema,
  uploadCoverResponseSchema,
} from "@/shared/schemas/responses/covers";
import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import type { Task } from "@/shared/types/api";
import { api, ApiError } from "@/web/lib/api/client";
import { countDirectWrite } from "@/web/lib/api/client-writes";
import { accountInUse } from "@/web/lib/offline/account";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

import { changeRow } from "./cached-rows";
import { projectCopies, type ProjectInput, staleAfterProjectWrite } from "./projects";
import { changeTask } from "./task-copies";
import { scopeOf, staleAfterTaskWrite, type TaskInput } from "./tasks";

type Cover = Pick<Task, "coverImageKey" | "coverUnsplash">;

export type CoverTarget = TaskInput | ProjectInput;

interface CoverOwner {
  path: string;
  show: (cover: Cover) => { undo: () => void; confirm: (saved: Cover) => void };
  refresh: (answer: "sent" | "refused") => void;
}

const NO_COVER = { coverImageKey: null, coverUnsplash: null } satisfies Cover;

const lastAnswerByPath = new Map<string, Promise<unknown>>();
const previewUrls = new Set<string>();

const coverOfTask = (qc: QueryClient, input: TaskInput): CoverOwner => ({
  path: `/api/tasks/${input.task.id}/cover`,
  show: (cover) => changeTask(qc, scopeOf(input), cover),
  refresh: (answer) => remoteRefreshFor(qc).refresh(...staleAfterTaskWrite(input, answer)),
});

const coverOfProject = (qc: QueryClient, input: ProjectInput): CoverOwner => ({
  path: `/api/projects/${input.project.id}/cover`,
  show: (cover) => changeRow(qc, projectCopies(input.project), input.project.id, cover),
  refresh: (answer) => remoteRefreshFor(qc).refresh(...staleAfterProjectWrite(input, answer)),
});

const coverOf = (qc: QueryClient, target: CoverTarget): CoverOwner =>
  "task" in target ? coverOfTask(qc, target) : coverOfProject(qc, target);

function assertStillFor(account: string | null): void {
  if (accountInUse() === account) return;
  throw new ApiError(
    409,
    "This tab has switched to a different account, so the cover wasn't changed.",
    WRITE_ERROR_CODES.accountMismatch
  );
}

async function changeCover(
  owner: CoverOwner,
  shown: Cover,
  send: () => Promise<Cover>
): Promise<void> {
  const account = accountInUse();
  const applied = owner.show(shown);
  const previous = lastAnswerByPath.get(owner.path) ?? Promise.resolve();
  const answered = previous.then(async () => {
    try {
      assertStillFor(account);
      applied.confirm(await send());
    } catch (error) {
      applied.undo();
      throw error;
    }
  });
  const settled = answered.catch(() => undefined);
  lastAnswerByPath.set(owner.path, settled);

  let answer: "sent" | "refused" = "refused";
  try {
    await countDirectWrite(() => answered);
    answer = "sent";
  } finally {
    if (lastAnswerByPath.get(owner.path) === settled) lastAnswerByPath.delete(owner.path);
    owner.refresh(answer);
  }
}

export function applyUnsplashCover(
  qc: QueryClient,
  target: CoverTarget,
  photo: UnsplashCoverPayload
): Promise<void> {
  const owner = coverOf(qc, target);
  return changeCover(owner, { ...NO_COVER, coverUnsplash: photo }, async () => {
    const { coverUnsplash } = await api.put<z.infer<typeof applyUnsplashCoverResponseSchema>>(
      `${owner.path}/unsplash`,
      photo
    );
    return { ...NO_COVER, coverUnsplash };
  });
}

export function removeCover(qc: QueryClient, target: CoverTarget): Promise<void> {
  const owner = coverOf(qc, target);
  return changeCover(owner, NO_COVER, async () => {
    await api.delete(owner.path);
    return NO_COVER;
  });
}

export async function uploadCover(qc: QueryClient, target: CoverTarget, file: File): Promise<void> {
  const owner = coverOf(qc, target);
  const preview = URL.createObjectURL(file);
  previewUrls.add(preview);
  const body = new FormData();
  body.append("file", file);
  try {
    await changeCover(owner, { ...NO_COVER, coverImageKey: preview }, async () => {
      const { coverImageKey } = await api.put<z.infer<typeof uploadCoverResponseSchema>>(
        owner.path,
        body
      );
      return { ...NO_COVER, coverImageKey };
    });
  } finally {
    previewUrls.delete(preview);
    URL.revokeObjectURL(preview);
  }
}

export type UploadedCover =
  { kind: "uploading"; previewUrl: string } | { kind: "stored"; key: string } | { kind: "none" };

export function uploadedCover(coverImageKey: string | null | undefined): UploadedCover {
  if (!coverImageKey) return { kind: "none" };
  if (previewUrls.has(coverImageKey)) return { kind: "uploading", previewUrl: coverImageKey };
  // Not "stored": the offline copy can hold the preview of a page closed mid-upload.
  if (coverImageKey.startsWith("blob:")) return { kind: "none" };
  return { kind: "stored", key: coverImageKey };
}
