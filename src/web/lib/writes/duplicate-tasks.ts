import type { QueryClient } from "@tanstack/react-query";

import type { Task } from "@/shared/types/api";
import { api } from "@/web/lib/api/client";
import { whenEditsAreSaved } from "@/web/lib/api/client-saved-edits";
import { queryKeys } from "@/web/lib/query-keys";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

import { addToProject } from "./task-copies";
import { staleAfterTaskWrite, type TaskInput } from "./tasks";

export async function duplicateTasks(qc: QueryClient, inputs: readonly TaskInput[]): Promise<void> {
  await whenEditsAreSaved();
  await Promise.all(
    inputs.map(async (input) => {
      const { task } = await api.post<{ task: Task }>(`/api/tasks/${input.task.id}/duplicate`, {});
      addToProject(qc, task);
      remoteRefreshFor(qc).refresh(
        ...staleAfterTaskWrite(input, "sent"),
        queryKeys.projects.tasks(input.task.projectId)
      );
    })
  );
}
