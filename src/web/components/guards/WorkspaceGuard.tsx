import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";

import { Center } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import { isUnavailableOffline } from "@/web/components/sync/use-online-only";
import { Spinner, Text } from "@/web/components/ui";
import { findWorkspaceBySlug } from "@/web/contexts/WorkspaceContext";
import { workspaceQuery, workspacesQuery } from "@/web/lib/queries";

export function WorkspaceGuard({ children }: { children: ReactNode }) {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();

  const listQuery = useQuery({
    ...workspacesQuery(),
  });
  const { data, error, isLoading: loading } = listQuery;

  const workspaces = data?.workspaces ?? [];
  const workspace = workspaceSlug ? findWorkspaceBySlug(workspaces, workspaceSlug) : undefined;

  const detailQuery = useQuery({
    ...workspaceQuery(workspace?.id ?? ""),
    staleTime: 5 * 60_000,
    enabled: !!workspace?.id,
  });
  const { isLoading: detailLoading, error: detailError } = detailQuery;

  if (isUnavailableOffline(listQuery) || (workspace && isUnavailableOffline(detailQuery))) {
    return <OfflineUnavailable what="This workspace" className="min-h-screen" />;
  }

  if (loading || detailLoading) {
    return (
      <Center className="min-h-screen">
        <Spinner size="lg" />
      </Center>
    );
  }

  if (error || detailError) {
    return (
      <Center className="min-h-screen">
        <Text variant="body-1" color="muted">
          {error?.message ?? detailError?.message}
        </Text>
      </Center>
    );
  }

  if (!workspace) {
    return <Navigate to="/workspaces" replace />;
  }

  return <>{children}</>;
}
