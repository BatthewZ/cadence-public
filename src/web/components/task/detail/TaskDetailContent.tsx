import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, SmilePlus, Trash2, X } from "lucide-react";
import {
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";
import { useParams } from "react-router-dom";

import type { TaskDetail } from "@/shared/types/api";
import { CoverImage } from "@/web/components/cover/CoverImage";
import { Input } from "@/web/components/form/Input";
import { Divider, Stack } from "@/web/components/layout";
import { EditableMarkdown } from "@/web/components/markdown/EditableMarkdown";
import { RoleNotice } from "@/web/components/shell/RoleNotice";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import { isUnavailableOffline, useOnlineOnly } from "@/web/components/sync/use-online-only";
import { useAppShell } from "@/web/components/ui/AppShell";
import { Button } from "@/web/components/ui/Button";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { IconButton } from "@/web/components/ui/IconButton";
import { IconDisplay } from "@/web/components/ui/IconDisplay";
import { IconGrid } from "@/web/components/ui/IconPicker";
import { Popover } from "@/web/components/ui/Popover";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { Skeleton } from "@/web/components/ui/Skeleton";
import { Text } from "@/web/components/ui/Text";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { useTaskComments } from "@/web/hooks/use-task-comments";
import { taskQuery } from "@/web/lib/queries";
import { cn } from "@/web/util/style/style";

import { DiscardedEdit } from "./DiscardedEdit";
import { FieldProblem } from "./FieldProblem";
import { TaskActivityFeed } from "./TaskActivityFeed";
import { TaskAttachmentSection } from "./TaskAttachmentSection";
import { TaskCommentSection } from "./TaskCommentSection";
import { TaskDetailProperties } from "./TaskDetailProperties";
import { TaskSubtaskList } from "./TaskSubtaskList";
import type { RestorableDraft } from "./use-field-draft";
import { useTaskDetail } from "./use-task-detail";

interface TaskDetailContentProps {
  taskId: string;
  titleId: string;
  members: WorkspaceMember[];
  onClose: () => void;
  onDeleted: () => void;
}

export function TaskDetailContent({ taskId, titleId, onClose, ...props }: TaskDetailContentProps) {
  const result = useQuery(taskQuery(taskId));
  const comments = useTaskComments(taskId);
  const task = result.data?.task;

  if (task) {
    return (
      <LoadedTask
        key={taskId}
        loaded={task}
        titleId={titleId}
        comments={comments}
        onClose={onClose}
        {...props}
      />
    );
  }

  const isOffline = isUnavailableOffline(result);
  const isLoading = result.isLoading && !isOffline;
  return (
    <>
      <Header onClose={onClose}>
        <h2 id={titleId} className="sr-only">
          Task
        </h2>
        {isLoading && <Skeleton variant="text" className="h-6 w-2/3" />}
      </Header>
      {isLoading && <LoadingProperties />}
      {isOffline && <OfflineUnavailable what="This task" />}
      {result.isError && !isOffline && (
        <div className="px-r3 py-r4">
          <QueryErrorRetry
            message={`This task couldn’t be loaded: ${result.error.message}`}
            onRetry={result.refetch}
          />
        </div>
      )}
    </>
  );
}

function LoadingProperties() {
  return (
    <Stack gap="r5" className="px-r3 py-r4">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex min-h-[2rem] items-center">
          <Skeleton variant="text" className="mr-r4 h-3 w-[6.25rem] shrink-0" />
          <Skeleton variant="rectangular" className="h-7 flex-1 rounded" />
        </div>
      ))}
    </Stack>
  );
}

function Header({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-r5 border-b border-border-default bg-surface-0 px-r3 py-r5">
      <div className="flex min-w-0 flex-1 items-center gap-r5">{children}</div>
      <IconButton aria-label="Close task" onClick={onClose}>
        <X size={18} />
      </IconButton>
    </div>
  );
}

interface LoadedTaskProps extends Omit<TaskDetailContentProps, "taskId"> {
  loaded: TaskDetail;
  comments: ReturnType<typeof useTaskComments>;
}

function LoadedTask({ loaded, titleId, comments, members, onClose, onDeleted }: LoadedTaskProps) {
  const { isMobile } = useAppShell();
  const pageProjectId = useParams().projectId;
  const duplicateOnlineOnly = useOnlineOnly();
  const detail = useTaskDetail({ loaded, onDeleted });
  const { task, permissions, actions, editing, cover } = detail;
  const { title, description, patch } = editing;
  const canEdit = permissions.canEditTasks;
  const actionIconSize = isMobile ? 18 : 14;

  return (
    <>
      <CoverImage
        coverUrl={cover.coverUrl}
        coverSrcSet={cover.coverSrcSet}
        coverAttribution={cover.coverAttribution}
        onUpload={(file) => void cover.handleCoverUpload(file)}
        onApplyUnsplash={(photo) => void cover.handleCoverApplyUnsplash(photo)}
        onRemove={() => void cover.handleCoverRemove()}
        uploading={cover.coverUploading}
        editable={canEdit}
        position={task.coverImagePosition}
        onPositionChange={(position) => void cover.handleCoverPositionChange(position)}
        roundedTop={false}
      />

      <Header onClose={onClose}>
        <TaskIcon
          icon={task.icon ?? null}
          canEdit={canEdit}
          onChange={(icon) => void patch({ icon })}
        />
        <TaskTitle id={titleId} stored={task.title} draft={title} canEdit={canEdit} />
      </Header>

      {task.projectId !== pageProjectId && (
        <RoleNotice
          isResolved={permissions.isResolved}
          rosterStatus={permissions.rosterStatus}
          retryRoster={permissions.retryRoster}
          className="mx-r3 mt-r4"
        />
      )}

      <div className="px-r3 pt-r4 pb-r5">
        <CompleteButton
          completed={task.completed}
          canEdit={canEdit}
          onToggle={() => void actions.toggleComplete()}
        />
      </div>

      <div className="px-r3 py-r4">
        <TaskDetailProperties
          task={task}
          taskGroups={detail.taskGroups}
          members={members}
          canEdit={canEdit}
          cost={editing.cost}
          dates={editing.dates}
          onPatch={(fields) => void patch(fields)}
          onAssign={(assignee) => void actions.assignTo(assignee)}
          onMove={(taskGroupId) => void actions.moveTo(taskGroupId)}
        />
      </div>

      <Section heading="Description">
        <EditableMarkdown
          value={task.description ?? ""}
          draft={description.draft}
          onDraftChange={description.change}
          onCancel={description.cancel}
          onSave={description.save}
          members={members}
          readOnly={!canEdit}
          density="compact"
          placeholder={canEdit ? "Add a description…" : "No description"}
        />
        {description.canRestore && canEdit && <DiscardedEdit onRestore={description.restore} />}
      </Section>

      <Section heading={`Subtasks (${task.subtasks.length})`}>
        <TaskSubtaskList subtasks={detail.subtasks} canEdit={canEdit} />
      </Section>

      <Divider />
      <TaskAttachmentSection task={task} workspaceId={detail.workspaceId} readOnly={!canEdit} />

      <Section heading={`Comments (${task.commentCount})`}>
        <TaskCommentSection
          list={comments}
          actions={detail.comments}
          members={members}
          currentUserId={detail.currentUserId}
          canEdit={canEdit}
        />
      </Section>

      <Section>
        <TaskActivityFeed taskId={task.id} members={members} />
      </Section>

      {canEdit && (
        <Section>
          <div className={cn("flex items-center", isMobile ? "gap-r4" : "gap-r5")}>
            <TextAction
              className="text-primary"
              onClick={() => void actions.duplicate()}
              disabled={duplicateOnlineOnly.disabled}
              title={duplicateOnlineOnly.title}
            >
              <Copy size={actionIconSize} />
              Duplicate task
            </TextAction>
            <TextAction className="text-status-error" onClick={actions.askToDelete}>
              <Trash2 size={actionIconSize} />
              Delete task
            </TextAction>
          </div>
        </Section>
      )}

      <ConfirmDialog
        open={actions.isConfirmingDelete}
        onClose={actions.keep}
        onConfirm={() => void actions.deleteForGood()}
        title="Delete Task"
      >
        Are you sure? This cannot be undone.
      </ConfirmDialog>
    </>
  );
}

function Section({ heading, children }: { heading?: string; children: ReactNode }) {
  return (
    <>
      <Divider />
      <div className="px-r3 py-r4">
        {heading && (
          <Text as="h3" variant="body-3" weight="semibold" color="secondary" className="mb-r5">
            {heading}
          </Text>
        )}
        {children}
      </div>
    </>
  );
}

function TextAction({ className, ...props }: ComponentPropsWithRef<"button">) {
  const { isMobile } = useAppShell();
  return (
    <button
      type="button"
      className={cn(
        "flex cursor-pointer items-center gap-r6 rounded text-body-3 duration-fast hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50",
        isMobile && "px-r6 py-r4 text-body-2",
        className
      )}
      {...props}
    />
  );
}

function CompleteButton({
  completed,
  canEdit,
  onToggle,
}: {
  completed: boolean;
  canEdit: boolean;
  onToggle: () => void;
}) {
  if (!completed) {
    return (
      <Button className="w-full" disabled={!canEdit} onClick={onToggle}>
        Mark complete
      </Button>
    );
  }
  return (
    <Button
      variant="ghost"
      aria-label={canEdit ? "Completed, mark incomplete" : "Completed"}
      className="w-full justify-between border border-status-success/30 bg-status-success-bg text-status-success hover:bg-status-success-bg/80"
      disabled={!canEdit}
      onClick={onToggle}
    >
      <span className="inline-flex items-center gap-1">
        <CheckCircle2 size={14} />
        Completed
      </span>
      {canEdit && <span className="font-normal underline">Mark incomplete</span>}
    </Button>
  );
}

function TaskIcon({
  icon,
  canEdit,
  onChange,
}: {
  icon: string | null;
  canEdit: boolean;
  onChange: (icon: string | null) => void;
}) {
  const frame = "inline-flex size-8 shrink-0 items-center justify-center text-fg-secondary";
  if (!canEdit) {
    return icon ? (
      <span className={frame}>
        <IconDisplay name={icon} size={20} />
      </span>
    ) : null;
  }
  return (
    <Popover placement="bottom-start" portal={false}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cn(
            frame,
            "cursor-pointer rounded duration-fast hover:bg-surface-2 active:bg-surface-3"
          )}
          aria-label={icon ? `Task icon: ${icon}` : "Add icon"}
        >
          {icon ? <IconDisplay name={icon} size={20} /> : <SmilePlus size={20} />}
        </button>
      </Popover.Trigger>
      <Popover.Content className="w-72 p-r5">
        <IconGrid value={icon} onChange={onChange} tooltipPortal={false} />
      </Popover.Content>
    </Popover>
  );
}

function TaskTitle({
  id,
  stored,
  draft,
  canEdit,
}: {
  id: string;
  stored: string;
  draft: RestorableDraft;
  canEdit: boolean;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const endedByKey = useRef(false);
  const problemId = useId();
  const isEditing = draft.isOpen && canEdit;

  useEffect(() => {
    if (isEditing || !endedByKey.current) return;
    endedByKey.current = false;
    buttonRef.current?.focus();
  }, [isEditing]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    endedByKey.current = true;
    if (event.key === "Enter") draft.save();
    else draft.cancel();
  };

  if (isEditing) {
    return (
      <div className="min-w-0 flex-1">
        <h2 id={id}>
          <Input
            autoFocus
            aria-label="Task title"
            aria-invalid={draft.problem !== null}
            aria-describedby={draft.problem ? problemId : undefined}
            value={draft.value}
            onChange={(e) => {
              endedByKey.current = false;
              draft.change(e.target.value);
            }}
            onBlur={draft.save}
            onKeyDown={handleKeyDown}
            className="rounded bg-transparent px-r6 py-r6 text-h5 font-semibold"
          />
        </h2>
        {draft.problem && <FieldProblem id={problemId}>{draft.problem}</FieldProblem>}
      </div>
    );
  }

  return (
    <div className="min-w-0 flex-1">
      <Text as="h2" id={id} variant="h5" weight="semibold" className="truncate">
        {canEdit ? (
          <button
            ref={buttonRef}
            type="button"
            title={stored}
            onClick={draft.start}
            className="block w-full cursor-pointer truncate rounded text-left duration-fast hover:text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus"
          >
            {stored}
          </button>
        ) : (
          <span title={stored}>{stored}</span>
        )}
      </Text>
      {draft.canRestore && canEdit && <DiscardedEdit onRestore={draft.restore} />}
    </div>
  );
}
