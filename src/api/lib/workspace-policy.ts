import { eq } from "drizzle-orm";

import type { Database } from "../../db";
import { workspace } from "../../db/schema/workspace";
import type { WorkspacePolicy } from "../../shared/types/workspace-policy";
import {
  DEFAULT_WORKSPACE_POLICY,
  resolveWorkspacePolicy,
} from "../../shared/types/workspace-policy";

export async function loadWorkspacePolicy(
  db: Database,
  workspaceId: string
): Promise<WorkspacePolicy> {
  const [row] = await db
    .select({ policy: workspace.policy })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);

  if (!row) return { ...DEFAULT_WORKSPACE_POLICY };
  return resolveWorkspacePolicy(row.policy);
}
