import { Check, Pencil, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

import type { Comment } from "@/shared/types/api";
import { Row, Stack } from "@/web/components/layout";
import { Markdown } from "@/web/components/markdown/Markdown";
import { MarkdownEditor } from "@/web/components/markdown/MarkdownEditor";
import { Avatar } from "@/web/components/ui/Avatar";
import { Button } from "@/web/components/ui/Button";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { IconButton } from "@/web/components/ui/IconButton";
import { Text } from "@/web/components/ui/Text";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import type { useTaskCommentActions } from "@/web/hooks/use-task-comment-actions";
import type { useTaskComments } from "@/web/hooks/use-task-comments";

import { CommentSkeletonList } from "./CommentSkeletonList";
import { DiscardedEdit } from "./DiscardedEdit";
import { leaveTextOnEscape } from "./leave-text-on-escape";

type CommentActions = ReturnType<typeof useTaskCommentActions>;

interface TaskCommentSectionProps {
  list: ReturnType<typeof useTaskComments>;
  actions: CommentActions;
  members: WorkspaceMember[];
  currentUserId: string | undefined;
  canEdit: boolean;
}

export function TaskCommentSection({
  list,
  actions,
  members,
  currentUserId,
  canEdit,
}: TaskCommentSectionProps) {
  const [deleting, setDeleting] = useState<Comment | null>(null);

  return (
    <>
      {list.isError && (
        <Text variant="body-2" color="secondary" className="mb-r4">
          Failed to load comments.
        </Text>
      )}
      <Stack gap="r4">
        {list.isLoading && <CommentSkeletonList />}
        {list.comments.map((comment) => (
          <CommentCard
            key={comment.id}
            comment={comment}
            actions={actions}
            members={members}
            isOwn={currentUserId === comment.authorId}
            onDelete={() => setDeleting(comment)}
          />
        ))}

        {list.hasNextPage && (
          <div className="flex justify-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void list.fetchNextPage()}
              disabled={list.isFetchingNextPage}
            >
              {list.isFetchingNextPage ? "Loading..." : "Load more comments"}
            </Button>
          </div>
        )}

        {canEdit && (
          <>
            <div onKeyDown={(e) => leaveTextOnEscape(e, actions.draft)}>
              <MarkdownEditor
                value={actions.draft}
                onChange={actions.setDraft}
                members={members}
                density="compact"
                collapsible
                placeholder="Write a comment... Use @ to mention"
              />
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={() => void actions.add()}
                disabled={!actions.draft.trim() || actions.isAdding}
              >
                {actions.isAdding ? "Sending..." : "Comment"}
              </Button>
            </div>
          </>
        )}
      </Stack>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void actions.remove(deleting.id);
          setDeleting(null);
        }}
        title="Delete comment?"
      >
        This cannot be undone.
      </ConfirmDialog>
    </>
  );
}

function CommentCard({
  comment,
  actions,
  members,
  isOwn,
  onDelete,
}: {
  comment: Comment;
  actions: CommentActions;
  members: WorkspaceMember[];
  isOwn: boolean;
  onDelete: () => void;
}) {
  const author = members.find((m) => m.userId === comment.authorId);
  const edit = actions.edits[comment.id];
  const wasEdited =
    comment.updatedAt &&
    new Date(comment.updatedAt).getTime() !== new Date(comment.createdAt).getTime();

  return (
    <div className="group rounded-md border border-border-default p-r4">
      <Row gap="r5" align="center" className="mb-r6">
        <Avatar size="xs" name={comment.authorName} src={author?.user.image} />
        <Text variant="body-3" weight="semibold">
          {comment.authorName}
        </Text>
        <Text variant="body-3" color="muted" className="ml-auto">
          {new Date(comment.createdAt).toLocaleDateString()}
          {wasEdited && (
            <span
              className="ml-1 italic"
              title={`Edited ${new Date(comment.updatedAt).toLocaleDateString()}`}
            >
              (edited)
            </span>
          )}
        </Text>
        {isOwn && !edit && (
          <Row gap="r6" className="hover-reveal focus-within:opacity-100!">
            <IconButton
              aria-label="Edit comment"
              className="p-1"
              onClick={() => actions.startEdit(comment)}
            >
              <Pencil size={14} />
            </IconButton>
            <IconButton
              aria-label="Delete comment"
              className="p-1 text-status-error"
              onClick={onDelete}
            >
              <Trash2 size={14} />
            </IconButton>
          </Row>
        )}
      </Row>
      {edit ? (
        <CommentEditor id={comment.id} text={edit.text} actions={actions} members={members} />
      ) : (
        <Markdown density="compact" members={members}>
          {comment.body}
        </Markdown>
      )}
      {!edit && actions.discardedEditId === comment.id && (
        <DiscardedEdit onRestore={actions.restoreEdit} />
      )}
    </div>
  );
}

function CommentEditor({
  id,
  text,
  actions,
  members,
}: {
  id: string;
  text: string;
  actions: CommentActions;
  members: WorkspaceMember[];
}) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      actions.cancelEdit(id);
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void actions.saveEdit(id);
    }
  };

  return (
    <div onKeyDown={handleKeyDown}>
      <Stack gap="r6">
        <MarkdownEditor
          value={text}
          onChange={(next) => actions.changeEdit(id, next)}
          members={members}
          density="compact"
          autoFocus
        />
        <Row gap="r6" className="justify-end">
          <IconButton
            aria-label="Cancel editing"
            className="p-1"
            onClick={() => actions.cancelEdit(id)}
          >
            <X size={14} />
          </IconButton>
          <IconButton
            aria-label="Save comment"
            className="p-1 text-status-success"
            disabled={!text.trim()}
            onClick={() => void actions.saveEdit(id)}
          >
            <Check size={14} />
          </IconButton>
        </Row>
      </Stack>
    </div>
  );
}
