import { useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_TASK,
} from "@/shared/schemas/attachment";
import { Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { Text } from "@/web/components/ui/Text";
import { useToast } from "@/web/components/ui/ToastContext";
import {
  type Attachment,
  deleteAttachment,
  uploadAttachments,
  useTaskAttachments,
} from "@/web/hooks/use-task-attachments";
import { apiErrorMessage } from "@/web/lib/api/client";
import type { TaskInput } from "@/web/lib/writes/tasks";

import { AttachmentRow } from "./AttachmentRow";
import { AttachmentSkeletonList } from "./AttachmentSkeleton";
import { CompactDropZone } from "./CompactDropZone";
import { isImageType } from "./file-type";
import { ImageLightbox } from "./ImageLightbox";

interface TaskAttachmentSectionProps extends TaskInput {
  readOnly?: boolean;
}

export function TaskAttachmentSection({
  task,
  workspaceId,
  readOnly = false,
}: TaskAttachmentSectionProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { attachments, isLoading, isError } = useTaskAttachments(task.id);

  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const onlineOnly = useOnlineOnly();

  const imageAttachments = useMemo(
    () => attachments.filter((a) => isImageType(a.mimeType) && !a.id.startsWith("optimistic-")),
    [attachments]
  );

  const refuse = useCallback(
    (action: string, filename: string, error: unknown, fallback: string) =>
      toast(`Failed to ${action} "${filename}": ${apiErrorMessage(error, fallback)}`, {
        variant: "error",
      }),
    [toast]
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const accepted = files.filter((file) => {
        if (!(ALLOWED_ATTACHMENT_TYPES as readonly string[]).includes(file.type)) {
          toast(`"${file.name}" has an unsupported file type`, { variant: "error" });
          return false;
        }
        if (file.size > MAX_ATTACHMENT_SIZE) {
          toast(`"${file.name}" exceeds the 10MB limit`, { variant: "error" });
          return false;
        }
        return true;
      });
      const room = Math.max(0, MAX_ATTACHMENTS_PER_TASK - attachments.length);
      if (accepted.length > room) {
        toast(`Maximum of ${MAX_ATTACHMENTS_PER_TASK} attachments reached`, { variant: "error" });
      }
      await uploadAttachments(qc, { task, workspaceId }, accepted.slice(0, room), (file, error) =>
        refuse("upload", file.name, error, "Upload failed")
      );
    },
    [attachments.length, qc, refuse, task, toast, workspaceId]
  );

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleteTarget(null);
    try {
      await deleteAttachment(qc, { task, workspaceId }, deleteTarget.id);
    } catch (error) {
      refuse("delete", deleteTarget.filename, error, "Delete failed");
    }
  }, [deleteTarget, qc, refuse, task, workspaceId]);

  const handleImageClick = useCallback(
    (attachment: Attachment) => {
      const idx = imageAttachments.findIndex((a) => a.id === attachment.id);
      if (idx >= 0) setLightboxIndex(idx);
    },
    [imageAttachments]
  );

  if (readOnly && !isLoading && attachments.length === 0) return null;

  return (
    <>
      <div className="px-r3 py-r4">
        <Text variant="body-3" weight="semibold" color="secondary" className="mb-r5">
          <span className="inline-flex items-center gap-1">
            <Paperclip size={14} />
            Attachments ({attachments.filter((a) => !a.id.startsWith("optimistic-")).length})
          </span>
        </Text>

        {isLoading && <AttachmentSkeletonList />}

        {isError && (
          <Text variant="body-2" color="secondary" className="mb-r4">
            Failed to load attachments.
          </Text>
        )}

        {!isLoading && (
          <Stack gap="r5">
            {attachments.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                readOnly={readOnly}
                onDelete={setDeleteTarget}
                onImageClick={handleImageClick}
              />
            ))}

            {!readOnly && onlineOnly.online && (
              <CompactDropZone
                onFilesSelected={(files) => void handleFilesSelected(files)}
                disabled={false}
                isEmpty={attachments.filter((a) => !a.id.startsWith("optimistic-")).length === 0}
              />
            )}
            {!readOnly && !onlineOnly.online && (
              <Text
                variant="body-3"
                color="muted"
                className="rounded-md border border-dashed border-border-default py-r5 text-center"
              >
                Uploading files needs a connection.
              </Text>
            )}
          </Stack>
        )}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteConfirm()}
        title="Delete attachment?"
      >
        This will permanently remove {deleteTarget?.filename}.
      </ConfirmDialog>

      {lightboxIndex !== null && (
        <ImageLightbox
          images={imageAttachments}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </>
  );
}
