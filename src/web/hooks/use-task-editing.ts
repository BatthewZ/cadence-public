import { useQueryClient } from "@tanstack/react-query";
import { useReducer, useState } from "react";

import { WRITE_ERROR_CODES } from "@/shared/constants/offline-sync";
import type { TaskDetail } from "@/shared/types/api";
import { copyMyVersion } from "@/web/components/sync/copy-my-version";
import { centsIn, costText, problemWithCost } from "@/web/components/task/detail/cost-text";
import {
  type EditDraft,
  isChanged,
  type TaskDraftsState,
} from "@/web/components/task/detail/task-drafts";
import {
  keptDraft,
  useFieldDraft,
  useRestorableDraft,
} from "@/web/components/task/detail/use-field-draft";
import { useToast } from "@/web/components/ui/ToastContext";
import { ApiError } from "@/web/lib/api/client";
import { taskQuery } from "@/web/lib/queries";
import { editTask, type TaskEdit } from "@/web/lib/writes/tasks";
import { problemWithTitle } from "@/web/lib/writes/text-limits";
import { useWrite } from "@/web/lib/writes/use-write";

const CONFLICT_TOAST_MS = 15_000;

interface UseTaskEditingOptions {
  task: TaskDetail;
  workspaceId: string;
  drafts: TaskDraftsState;
}

export function useTaskEditing({ task, workspaceId, drafts }: UseTaskEditingOptions) {
  const [{ description: descriptionDraft }, changeDrafts, latestDrafts] = drafts;
  const qc = useQueryClient();
  const { toast } = useToast();
  const edit = useWrite(editTask);
  const [, showBeforeNextPaint] = useReducer((renders: number) => renders + 1, 0);
  const [discardedDescription, setDiscardedDescription] = useState<EditDraft | null>(null);

  const patch = async (fields: TaskEdit) => {
    const saving = edit({ task, workspaceId, fields });
    showBeforeNextPaint();
    await saving;
  };

  const title = useRestorableDraft({
    slot: keptDraft(drafts, "title"),
    stored: task.title,
    problemWith: problemWithTitle,
    commit: (value) => {
      const trimmed = value.trim();
      if (trimmed && trimmed !== task.title) void patch({ title: trimmed });
    },
  });

  const cost = useFieldDraft({
    slot: keptDraft(drafts, "cost"),
    stored: costText(task.cost),
    problemWith: problemWithCost,
    commit: (value) => {
      const cents = centsIn(value);
      if (cents !== task.cost) void patch({ cost: cents });
    },
  });

  const storedDescription = task.description ?? "";

  const changeDescription = (text: string) => {
    setDiscardedDescription(null);
    changeDrafts(({ description }) => ({
      description: { text, base: description?.base ?? storedDescription },
    }));
  };

  function keepMineAfterConflict(error: ApiError, mine: string) {
    const isForgotten = latestDrafts().description === null;
    if (isForgotten) return;
    const theirs = (error.body as { task?: TaskDetail } | undefined)?.task;
    if (theirs) {
      qc.setQueryData(
        taskQuery(task.id).queryKey,
        (cached) => cached && { ...cached, task: { ...cached.task, ...theirs } }
      );
    }
    changeDrafts(({ description }) => ({
      description: description && {
        ...description,
        base: theirs ? (theirs.description ?? "") : storedDescription,
      },
    }));
    toast(
      "Someone else changed this description while you were editing, so your edit wasn't saved. Your text is still in the editor.",
      {
        variant: "error",
        title: "Description not saved",
        duration: CONFLICT_TOAST_MS,
        action: { label: "Copy my version", onClick: () => copyMyVersion(mine, toast) },
      }
    );
  }

  async function saveDescription() {
    if (!descriptionDraft) return;
    const { text, base } = descriptionDraft;
    if (isChanged(descriptionDraft)) {
      const outcome = await edit(
        { task, workspaceId, fields: { description: text || null }, descriptionBase: base },
        (error) => {
          if (error instanceof ApiError && error.code === WRITE_ERROR_CODES.descriptionConflict) {
            keepMineAfterConflict(error, text);
          } else {
            toast(editTask.refusalMessage(error), { variant: "error" });
          }
        }
      );
      if (outcome.status === "refused") return;
    }
    changeDrafts(({ description }) => ({
      description:
        description && description.text !== text ? { text: description.text, base: text } : null,
    }));
  }

  return {
    patch,
    title,
    cost,
    dates: {
      start: keptDraft(drafts, "startDate"),
      due: keptDraft(drafts, "dueDate"),
      repeatEnd: keptDraft(drafts, "repeatEnd"),
    },
    description: {
      draft: descriptionDraft?.text ?? null,
      canRestore: discardedDescription !== null,
      change: changeDescription,
      cancel: () => {
        if (descriptionDraft && isChanged(descriptionDraft)) {
          setDiscardedDescription(descriptionDraft);
        }
        changeDrafts(() => ({ description: null }));
      },
      restore: () => {
        setDiscardedDescription(null);
        changeDrafts(() => ({ description: discardedDescription }));
      },
      save: saveDescription,
    },
  };
}
