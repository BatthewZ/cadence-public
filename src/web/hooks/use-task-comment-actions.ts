import { useCallback, useState } from "react";

import type { Comment, TaskDetail } from "@/shared/types/api";
import {
  type EditDraft,
  isChanged,
  type TaskDraftsState,
  withDraft,
} from "@/web/components/task/detail/task-drafts";
import { createComment, deleteComment, editComment } from "@/web/lib/writes/comments";
import { useWrite } from "@/web/lib/writes/use-write";

interface UseTaskCommentActionsOptions {
  task: TaskDetail;
  workspaceId: string;
  currentUser: { id: string; name: string } | undefined;
  drafts: TaskDraftsState;
}

export function useTaskCommentActions({
  task,
  workspaceId,
  currentUser,
  drafts: [drafts, changeDrafts],
}: UseTaskCommentActionsOptions) {
  const create = useWrite(createComment);
  const edit = useWrite(editComment);
  const remove = useWrite(deleteComment);
  const [isAdding, setIsAdding] = useState(false);
  const [discardedEdit, setDiscardedEdit] = useState<{ id: string; draft: EditDraft } | null>(null);

  const setDraft = useCallback(
    (comment: string) => changeDrafts(() => ({ comment })),
    [changeDrafts]
  );

  const setEdit = useCallback(
    (commentId: string, next: EditDraft | null) =>
      changeDrafts(({ commentEdits }) => ({
        commentEdits: withDraft(commentEdits, commentId, next),
      })),
    [changeDrafts]
  );

  async function add() {
    const body = drafts.comment.trim();
    if (!body || !currentUser) return;
    setDraft("");
    setIsAdding(true);
    const { id, name } = currentUser;
    const outcome = await create({
      task,
      workspaceId,
      id: crypto.randomUUID(),
      body,
      author: { id, name },
    });
    setIsAdding(false);
    if (outcome.status !== "refused") return;
    changeDrafts(({ comment: typedSince }) => ({
      comment: typedSince.trim() ? `${body}\n\n${typedSince}` : body,
    }));
  }

  async function saveEdit(commentId: string) {
    const draft = drafts.commentEdits[commentId];
    const body = draft?.text.trim();
    if (!draft || !body) return;
    setEdit(commentId, null);
    if (!isChanged(draft)) return;
    const outcome = await edit({ task, workspaceId, commentId, body });
    if (outcome.status !== "refused") return;
    changeDrafts(({ commentEdits }) => ({ commentEdits: { [commentId]: draft, ...commentEdits } }));
  }

  return {
    draft: drafts.comment,
    setDraft,
    isAdding,
    add,
    edits: drafts.commentEdits,
    startEdit: ({ id, body }: Pick<Comment, "id" | "body">) => {
      setDiscardedEdit(null);
      setEdit(id, { text: body, base: body });
    },
    changeEdit: (id: string, text: string) =>
      setEdit(id, { text, base: drafts.commentEdits[id]?.base ?? text }),
    cancelEdit: (id: string) => {
      const draft = drafts.commentEdits[id];
      if (draft && isChanged(draft)) setDiscardedEdit({ id, draft });
      setEdit(id, null);
    },
    discardedEditId: discardedEdit?.id ?? null,
    restoreEdit: () => {
      if (!discardedEdit) return;
      setEdit(discardedEdit.id, discardedEdit.draft);
      setDiscardedEdit(null);
    },
    saveEdit,
    remove: async (commentId: string) => {
      await remove({ task, workspaceId, commentId });
    },
  };
}
