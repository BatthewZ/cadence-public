import type { ReactNode } from "react";

import { Alert } from "@/web/components/ui";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";

export function AdminOnlyNotice({ children }: { children: ReactNode }) {
  const { canManageWorkspace, isResolved } = useWorkspacePermissions();

  if (!isResolved || canManageWorkspace) return null;

  return <Alert variant="info">{children}</Alert>;
}
