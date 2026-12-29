import type { QueryClient } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";
import { remoteRefreshFor } from "@/web/lib/remote-refresh";

export async function deleteWorkspace(qc: QueryClient, workspaceId: string): Promise<void> {
  await api.delete(`/api/workspaces/${workspaceId}`);
  remoteRefreshFor(qc).refresh(queryKeys.workspaces.all);
}
