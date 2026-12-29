import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, KeyRound } from "lucide-react";
import { useState } from "react";

import { Toggle } from "@/web/components/form";
import { Row, Stack } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import {
  isUnavailableOffline,
  loadStatus,
  useOnlineOnly,
} from "@/web/components/sync/use-online-only";
import {
  Alert,
  Button,
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIcon,
  EmptyStateTitle,
  Spinner,
  Text,
} from "@/web/components/ui";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useToast } from "@/web/components/ui/ToastContext";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { useWorkspaceProjects } from "@/web/hooks/use-workspace-projects";
import { api } from "@/web/lib/api/client";

import { AdminOnlyNotice } from "./AdminOnlyNotice";
import { ApiTokenList } from "./api-tokens/ApiTokenList";
import { CreateApiTokenDialog, type CreateApiTokenInput } from "./api-tokens/CreateApiTokenDialog";
import { RevokeTokenConfirmation } from "./api-tokens/RevokeTokenConfirmation";
import { RotateTokenDialog } from "./api-tokens/RotateTokenDialog";
import {
  type ApiTokenCreatedResponse,
  type ApiTokenRow,
  type ListApiTokensResponse,
} from "./api-tokens/types";

const apiTokenKeys = {
  list: (workspaceId: string, includeRevoked: boolean) =>
    ["workspaces", workspaceId, "api-tokens", { includeRevoked }] as const,
};

interface ApiTokensTabProps {
  workspaceId: string;
}

export function ApiTokensTab({ workspaceId }: ApiTokensTabProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { canManageWorkspace, isResolved } = useWorkspacePermissions();
  const issuanceDenied = isResolved && !canManageWorkspace;
  const onlineOnly = useOnlineOnly();

  const [createOpen, setCreateOpen] = useState(false);
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [rotateTarget, setRotateTarget] = useState<ApiTokenRow | null>(null);
  const [rotatedPlaintext, setRotatedPlaintext] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenRow | null>(null);

  const [showRevoked, setShowRevoked] = useState(false);

  const tokensQuery = useQuery({
    queryKey: apiTokenKeys.list(workspaceId, showRevoked),
    queryFn: () =>
      api.get<ListApiTokensResponse>(
        showRevoked
          ? `/api/workspaces/${workspaceId}/api-tokens?includeRevoked=true`
          : `/api/workspaces/${workspaceId}/api-tokens`
      ),
    enabled: !!workspaceId,
    staleTime: 30_000,
  });

  const projectsQuery = useWorkspaceProjects(workspaceId, {
    enabled: !!workspaceId,
  });

  function invalidateTokenList() {
    void qc.invalidateQueries({
      queryKey: ["workspaces", workspaceId, "api-tokens"] as const,
    });
  }

  const createMutation = useMutation({
    mutationFn: (input: CreateApiTokenInput) =>
      api.post<ApiTokenCreatedResponse>(`/api/workspaces/${workspaceId}/api-tokens`, input),
    onSuccess: (result) => {
      invalidateTokenList();
      setCreatedPlaintext(result.token.plaintext);
    },
  });

  const rotateMutation = useMutation({
    mutationFn: (tokenId: string) =>
      api.post<ApiTokenCreatedResponse>(
        `/api/workspaces/${workspaceId}/api-tokens/${tokenId}/rotate`,
        {}
      ),
    onSuccess: (result) => {
      invalidateTokenList();
      setRotatedPlaintext(result.token.plaintext);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (tokenId: string) =>
      api.delete(`/api/workspaces/${workspaceId}/api-tokens/${tokenId}`),
    onSuccess: () => {
      invalidateTokenList();
      toast("API token revoked.", { variant: "success" });
      setRevokeTarget(null);
    },
    onError: () => {
      toast("Failed to revoke token.", { variant: "error" });
    },
  });

  function handleOpenCreate() {
    createMutation.reset();
    setCreatedPlaintext(null);
    setCreateOpen(true);
  }

  function handleCloseCreate() {
    if (createMutation.isPending) return;
    setCreateOpen(false);
    setCreatedPlaintext(null);
    createMutation.reset();
  }

  async function handleCreate(input: CreateApiTokenInput) {
    await createMutation.mutateAsync(input);
  }

  function handleCreateRevealDismissed() {
    setCreateOpen(false);
    setCreatedPlaintext(null);
    createMutation.reset();
    toast("API token created.", { variant: "success" });
  }

  function handleOpenRotate(token: ApiTokenRow) {
    rotateMutation.reset();
    setRotatedPlaintext(null);
    setRotateTarget(token);
  }

  function handleCloseRotate() {
    if (rotateMutation.isPending) return;
    setRotateTarget(null);
    setRotatedPlaintext(null);
    rotateMutation.reset();
  }

  async function handleConfirmRotate() {
    if (!rotateTarget) return;
    await rotateMutation.mutateAsync(rotateTarget.id);
  }

  function handleRotateRevealDismissed() {
    setRotateTarget(null);
    setRotatedPlaintext(null);
    rotateMutation.reset();
    toast("Token rotated. Update your integrations within 7 days.", {
      variant: "success",
    });
  }

  function handleOpenRevoke(token: ApiTokenRow) {
    revokeMutation.reset();
    setRevokeTarget(token);
  }

  function handleCloseRevoke() {
    if (revokeMutation.isPending) return;
    setRevokeTarget(null);
  }

  function handleConfirmRevoke() {
    if (!revokeTarget) return;
    revokeMutation.mutate(revokeTarget.id);
  }

  const tokens = tokensQuery.data?.tokens ?? [];
  const projects = projectsQuery.data?.projects ?? [];
  const showEmpty = !tokensQuery.isLoading && !tokensQuery.error && tokens.length === 0;
  const showRevokedToggleId = "api-tokens-show-revoked";

  return (
    <>
      <Stack gap="r4">
        <Stack gap="r6" className="min-w-0">
          <Text variant="h5" weight="semibold">
            API Tokens
          </Text>
          <Text variant="body-2" color="secondary">
            Personal Access Tokens for integrating Cadence with Slack bots, GitHub Actions, and
            other tools.{" "}
            <a
              href="/api/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-r6 text-accent hover:underline"
            >
              View API docs
              <ExternalLink size={12} />
            </a>
          </Text>
        </Stack>

        <AdminOnlyNotice>
          Only workspace owners and admins can create or rotate API tokens. Ask a workspace admin if
          you need a token for an integration.
        </AdminOnlyNotice>

        <Row align="center" className="flex-wrap gap-r4">
          {!showEmpty && canManageWorkspace && (
            <Button
              variant="primary"
              size="md"
              onClick={handleOpenCreate}
              disabled={onlineOnly.disabled}
              title={onlineOnly.title}
            >
              <KeyRound size={16} className="mr-r6" />
              New Token
            </Button>
          )}
          <label
            htmlFor={showRevokedToggleId}
            className="ml-auto inline-flex items-center gap-r6 cursor-pointer select-none"
          >
            <Text variant="body-2" color="secondary">
              Show revoked
            </Text>
            <Toggle
              id={showRevokedToggleId}
              checked={showRevoked}
              onCheckedChange={setShowRevoked}
              aria-label="Show revoked tokens"
            />
          </label>
        </Row>

        {tokensQuery.error && !isUnavailableOffline(tokensQuery) && (
          <QueryErrorRetry
            message={tokensQuery.error.message || "Failed to load API tokens."}
            onRetry={() => tokensQuery.refetch()}
          />
        )}

        {isUnavailableOffline(tokensQuery) ? (
          <OfflineUnavailable what="This token list" className="min-h-0 py-r1" />
        ) : tokensQuery.isLoading ? (
          <Row justify="center" className="py-r1">
            <Spinner size="lg" />
          </Row>
        ) : showEmpty ? (
          <EmptyState size="md">
            <EmptyStateIcon>
              <KeyRound size={32} />
            </EmptyStateIcon>
            <EmptyStateTitle>No API tokens yet</EmptyStateTitle>
            <EmptyStateDescription>
              {issuanceDenied
                ? "A workspace owner or admin can issue a token to integrate Cadence with Slack, GitHub Actions, or your own tools."
                : "Generate a token to integrate Cadence with Slack, GitHub Actions, or your own tools."}
            </EmptyStateDescription>
            {canManageWorkspace && (
              <EmptyStateActions>
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleOpenCreate}
                  disabled={onlineOnly.disabled}
                  title={onlineOnly.title}
                >
                  <KeyRound size={16} className="mr-r6" />
                  New Token
                </Button>
              </EmptyStateActions>
            )}
          </EmptyState>
        ) : (
          <ApiTokenList
            tokens={tokens}
            projects={projects}
            canRotate={canManageWorkspace}
            onRotate={handleOpenRotate}
            onRevoke={handleOpenRevoke}
            onlineOnly={onlineOnly}
          />
        )}

        {revokeMutation.error && (
          <Alert variant="error">{revokeMutation.error.message || "Failed to revoke token."}</Alert>
        )}
      </Stack>

      {canManageWorkspace && (
        <>
          <CreateApiTokenDialog
            open={createOpen}
            onClose={handleCloseCreate}
            onSubmit={handleCreate}
            isPending={createMutation.isPending}
            errorMessage={createMutation.error?.message}
            plaintext={createdPlaintext}
            projects={projects}
            projectsStatus={loadStatus(projectsQuery)}
            retryProjects={() => void projectsQuery.refetch()}
            onRevealDismissed={handleCreateRevealDismissed}
          />

          <RotateTokenDialog
            open={rotateTarget !== null}
            tokenName={rotateTarget?.name}
            onClose={handleCloseRotate}
            onConfirm={handleConfirmRotate}
            isPending={rotateMutation.isPending}
            errorMessage={rotateMutation.error?.message}
            plaintext={rotatedPlaintext}
            onRevealDismissed={handleRotateRevealDismissed}
          />
        </>
      )}

      <RevokeTokenConfirmation
        open={revokeTarget !== null}
        tokenName={revokeTarget?.name}
        onClose={handleCloseRevoke}
        onConfirm={handleConfirmRevoke}
        isPending={revokeMutation.isPending}
      />
    </>
  );
}
