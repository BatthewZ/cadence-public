import { type QueryClient, useQuery } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";
import { addRow, type CachedRows, listIn, removeRow, rowsIn } from "@/web/lib/writes/cached-rows";
import { shiftCount } from "@/web/lib/writes/task-copies";
import { scopeOf, staleAfterTaskWrite, type TaskInput } from "@/web/lib/writes/tasks";

export interface Attachment {
  id: string;
  uploadId: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  uploaderName: string | null;
  uploaderImage: string | null;
  createdAt: string;
}

interface AttachmentsResponse {
  attachments: Attachment[];
}

const attachmentsOf = (taskId: string): CachedRows<Attachment> =>
  rowsIn(listIn(queryKeys.tasks.attachments(taskId), "attachments"));

function refresh(qc: QueryClient, input: TaskInput): void {
  remoteRefreshFor(qc).refresh(
    ...staleAfterTaskWrite(input, "sent"),
    queryKeys.projects.tasks(input.task.projectId)
  );
}

async function upload(qc: QueryClient, input: TaskInput, file: File): Promise<void> {
  const taskId = input.task.id;
  const url = URL.createObjectURL(file);
  const row = addRow(qc, attachmentsOf(taskId), {
    id: `optimistic-${crypto.randomUUID()}`,
    uploadId: "",
    filename: file.name,
    mimeType: file.type,
    size: file.size,
    url,
    uploaderName: null,
    uploaderImage: null,
    createdAt: new Date().toISOString(),
  });
  const count = shiftCount(qc, scopeOf(input), "attachmentCount", 1);
  const body = new FormData();
  body.append("file", file);
  try {
    const { attachment } = await api.post<{ attachment: Attachment }>(
      `/api/tasks/${taskId}/attachments`,
      body
    );
    row.confirm(attachment);
  } catch (error) {
    row.undo();
    count.undo();
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadAttachments(
  qc: QueryClient,
  input: TaskInput,
  files: readonly File[],
  onRefused: (file: File, error: unknown) => void
): Promise<void> {
  for (const file of files) {
    try {
      await upload(qc, input, file);
    } catch (error) {
      onRefused(file, error);
    }
  }
  refresh(qc, input);
}

export async function deleteAttachment(
  qc: QueryClient,
  input: TaskInput,
  attachmentId: string
): Promise<void> {
  const taskId = input.task.id;
  const row = removeRow(qc, attachmentsOf(taskId), attachmentId);
  const count = shiftCount(qc, scopeOf(input), "attachmentCount", -1);
  try {
    await api.delete(`/api/tasks/${taskId}/attachments/${attachmentId}`);
  } catch (error) {
    row.undo();
    count.undo();
    throw error;
  } finally {
    refresh(qc, input);
  }
}

export function useTaskAttachments(taskId: string, options?: { enabled?: boolean }) {
  const query = useQuery<AttachmentsResponse>({
    queryKey: queryKeys.tasks.attachments(taskId),
    queryFn: ({ signal }) =>
      api.get<AttachmentsResponse>(`/api/tasks/${taskId}/attachments`, { signal }),
    enabled: options?.enabled,
  });

  return {
    attachments: query.data?.attachments ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
