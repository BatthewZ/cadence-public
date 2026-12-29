import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type { Comment } from "@/shared/types/api";
import { apiErrorMessage } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";

import {
  addRow,
  type CachedRows,
  changeRow,
  editCached,
  type EditRows,
  removeRow,
  rowsIn,
} from "./cached-rows";
import { type Applied, defineWrite } from "./define-write";
import { request } from "./endpoints";
import { shiftCount } from "./task-copies";
import { scopeOf, staleAfterTaskWrite, type TaskInput } from "./tasks";
import { COMMENT_TEXTS } from "./text-limits";

export interface CommentsPage {
  comments: Comment[];
  nextCursor: string | null;
}

export type InfiniteCommentsData = InfiniteData<CommentsPage, unknown>;

const NO_PAGES: CommentsPage[] = [];

function commentsOn(taskId: string): CachedRows<Comment> {
  const key = queryKeys.tasks.comments(taskId);
  const loadedPages = (qc: QueryClient) =>
    qc.getQueryData<InfiniteCommentsData>(key)?.pages ?? NO_PAGES;

  function editPage(qc: QueryClient, index: number, change: EditRows): void {
    editCached<InfiniteCommentsData>(qc, key, (data) => {
      const pages = data.pages.map((page, i) => {
        if (i !== index) return page;
        return { ...page, comments: change(page.comments, `page ${index}`) as Comment[] };
      });
      return { ...data, pages };
    });
  }

  function startList(qc: QueryClient, change: EditRows): void {
    const comments = change([], "page 0") as Comment[];
    if (comments.length === 0) return;
    qc.setQueryData<InfiniteCommentsData>(
      key,
      { pages: [{ comments, nextCursor: null }], pageParams: [undefined] },
      { updatedAt: 0 }
    );
  }

  return rowsIn<Comment>(
    {
      edit: (qc, change) =>
        loadedPages(qc)
          .slice(0, -1)
          .forEach((_, index) => editPage(qc, index, change)),
    },
    {
      takesNewRows: true,
      edit: (qc, change) => {
        const last = loadedPages(qc).length - 1;
        if (last === -1) startList(qc, change);
        else editPage(qc, last, change);
      },
    }
  );
}

function withCount<A extends Applied>(
  qc: QueryClient,
  input: TaskInput,
  by: 1 | -1,
  comments: A
): A {
  const count = shiftCount(qc, scopeOf(input), "commentCount", by);
  return {
    ...comments,
    undo: () => {
      comments.undo();
      count.undo();
    },
  };
}

export interface NewCommentInput extends TaskInput {
  id: string;
  body: string;
  author: { id: string; name: string };
}

export const createComment = defineWrite({
  request: ({ task, id, body }: NewCommentInput) =>
    request(
      "POST /api/tasks/:taskId/comments",
      { taskId: task.id },
      { id, body },
      `Comment on “${task.title}”`
    ),
  apply: (qc, input) => {
    const { task, id, body, author } = input;
    const now = new Date().toISOString();
    const comment = {
      id,
      taskId: task.id,
      body,
      authorId: author.id,
      authorName: author.name,
      createdAt: now,
      updatedAt: now,
    };
    return withCount(qc, input, 1, addRow(qc, commentsOn(task.id), comment));
  },
  settle: (_qc, { reply, applied }) => applied.confirm(reply.comment),
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to add comment"),
  texts: COMMENT_TEXTS,
});

export interface CommentInput extends TaskInput {
  commentId: string;
}

export const editComment = defineWrite({
  request: ({ task, commentId, body }: CommentInput & { body: string }) =>
    request(
      "PATCH /api/comments/:commentId",
      { commentId },
      { body },
      `Edit comment on “${task.title}”`
    ),
  apply: (qc, { task, commentId, body }) =>
    changeRow(qc, commentsOn(task.id), commentId, { body, updatedAt: new Date().toISOString() }),
  settle: (_qc, { reply, applied }) => applied.confirm(reply.comment),
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to update comment"),
  texts: COMMENT_TEXTS,
});

export const deleteComment = defineWrite({
  request: ({ task, commentId }: CommentInput) =>
    request(
      "DELETE /api/comments/:commentId",
      { commentId },
      undefined,
      `Delete comment on “${task.title}”`
    ),
  apply: (qc, input) =>
    withCount(qc, input, -1, removeRow(qc, commentsOn(input.task.id), input.commentId)),
  settle: () => {},
  stale: staleAfterTaskWrite,
  refused: (error) => apiErrorMessage(error, "Failed to delete comment"),
});
