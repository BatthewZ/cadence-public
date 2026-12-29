import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Link2 } from "lucide-react";
import { type FormEvent, useState } from "react";

import type { Invitation } from "@/shared/types/invitations";
import { parseWorkspaceRole, ROLE_LABELS, type WorkspaceRole } from "@/shared/types/roles";
import { Input } from "@/web/components/form";
import { Container, Divider, Row, Stack } from "@/web/components/layout";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import { isUnavailableOffline, useOnlineOnly } from "@/web/components/sync/use-online-only";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Text,
} from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { useToast } from "@/web/components/ui/ToastContext";
import { useWorkspace, type WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { api, apiErrorMessage } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";
import { getRoleBadgeVariant } from "@/web/util/role-display";

import { ChangeRoleDialog } from "./components/ChangeRoleDialog";
import { InviteMemberDialog } from "./components/InviteMemberDialog";
import { getMemberColumns } from "./components/MemberColumns";
import { RemoveMemberDialog } from "./components/RemoveMemberDialog";
import { SettingsNav } from "./SettingsNav";

interface InvitationInput {
  email: string;
  role: WorkspaceRole;
}

export default function WorkspaceMembers() {
  const { workspace, members, membersStatus, retryMembers } = useWorkspace();
  useDocumentTitle(`${workspace.name} — Members`);
  const { toast } = useToast();
  const { canManageWorkspace, isWorkspaceOwner } = useWorkspacePermissions();

  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>("member");
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [selectedMember, setSelectedMember] = useState<WorkspaceMember | null>(null);
  const [newRole, setNewRole] = useState<WorkspaceRole>("member");
  const [memberPendingRemoval, setMemberPendingRemoval] = useState<WorkspaceMember | null>(null);
  const [removing, setRemoving] = useState(false);
  const [copyingLinkId, setCopyingLinkId] = useState<string | null>(null);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [copyFallbackUrl, setCopyFallbackUrl] = useState<{
    invitationId: string;
    url: string;
  } | null>(null);

  const workspaceId = workspace.id;
  const qc = useQueryClient();

  const invitationsQuery = useQuery({
    queryKey: queryKeys.workspaces.invitations(workspaceId),
    queryFn: () =>
      api.get<{ invitations: Invitation[] }>(`/api/workspaces/${workspaceId}/invitations`),
    staleTime: 5 * 60_000,
  });
  const { data: invitationsData, isLoading: invitationsLoading } = invitationsQuery;
  const onlineOnly = useOnlineOnly();
  const invitations = invitationsData?.invitations ?? [];

  const {
    mutateAsync: sendInvitation,
    isPending: inviting,
    error: inviteErrorObj,
  } = useMutation({
    mutationFn: (input: InvitationInput) =>
      api.post<unknown>(`/api/workspaces/${workspaceId}/invitations`, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.invitations(workspaceId) });
    },
  });
  const inviteError = inviteErrorObj?.message ?? null;

  const [updatingRole, setUpdatingRole] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  const columns = getMemberColumns({
    canManageWorkspace,
    isWorkspaceOwner,
    onChangeRole: (row) => {
      setSelectedMember(row);
      setNewRole(parseWorkspaceRole(row.role));
      setRoleDialogOpen(true);
    },
    onRemoveMember: (row) => {
      setMemberPendingRemoval(row);
    },
    onlineOnly,
  });

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;

    try {
      await sendInvitation({ email: inviteEmail.trim(), role: inviteRole });
      toast("Invitation sent.", { variant: "success" });
      setInviteDialogOpen(false);
      setInviteEmail("");
      setInviteRole("member");
    } catch {
      // the mutation holds the error, and the form shows it.
    }
  }

  async function handleCopyInviteLink(invitationId: string) {
    setCopyFallbackUrl(null);
    setCopyingLinkId(invitationId);
    try {
      const { url } = await api.get<{ url: string }>(
        `/api/workspaces/${workspaceId}/invitations/${invitationId}/link`
      );
      try {
        await navigator.clipboard.writeText(url);
        setCopiedLinkId(invitationId);
        window.setTimeout(() => setCopiedLinkId(null), 2000);
      } catch {
        setCopyFallbackUrl({ invitationId, url });
      }
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to get the invite link."), { variant: "error" });
    } finally {
      setCopyingLinkId(null);
    }
  }

  async function handleRevokeInvitation(invitationId: string) {
    try {
      await api.delete(`/api/workspaces/${workspaceId}/invitations/${invitationId}`);
      toast("Invitation revoked.", { variant: "success" });
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.invitations(workspaceId) });
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to revoke invitation."), { variant: "error" });
    }
  }

  async function handleChangeRole() {
    if (!selectedMember) return;
    setUpdatingRole(true);
    setRoleError(null);
    try {
      await api.patch(`/api/workspaces/${workspaceId}/members/${selectedMember.userId}`, {
        role: newRole,
      });
      toast("Role updated.", { variant: "success" });
      setRoleDialogOpen(false);
      setSelectedMember(null);
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.members(workspaceId) });
    } catch (err) {
      setRoleError(apiErrorMessage(err, "Failed to update role."));
    } finally {
      setUpdatingRole(false);
    }
  }

  async function handleRemoveMember() {
    if (!memberPendingRemoval) return;
    setRemoving(true);
    try {
      await api.delete(`/api/workspaces/${workspaceId}/members/${memberPendingRemoval.userId}`);
      toast("Member removed.", { variant: "success" });
      setMemberPendingRemoval(null);
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.members(workspaceId) });
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to remove member."), { variant: "error" });
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Container size="lg">
      <Stack gap="r3" className="py-r2">
        <Breadcrumbs>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
            {workspace.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/settings`}>Settings</Breadcrumbs.Item>
          <Breadcrumbs.Item current>Members</Breadcrumbs.Item>
        </Breadcrumbs>
        <Text variant="h3">Workspace Settings</Text>
        <SettingsNav basePath={`/w/${workspace.slug}/settings`} />

        <Row justify="between" align="center">
          <Text variant="body-2" color="secondary">
            {membersStatus === "ready" &&
              `${members.length} ${members.length === 1 ? "member" : "members"}`}
          </Text>
          {canManageWorkspace && (
            <Button
              variant="primary"
              size="md"
              onClick={() => setInviteDialogOpen(true)}
              disabled={onlineOnly.disabled}
              title={onlineOnly.title}
            >
              Invite Member
            </Button>
          )}
        </Row>

        <ListNotice what="Members" status={membersStatus} retry={retryMembers} />
        {(membersStatus === "ready" || membersStatus === "loading") && (
          <DataTable
            data={members}
            columns={columns}
            rowKey={(row) => row.id}
            loading={membersStatus === "loading"}
          />
        )}

        <Divider />

        <Text variant="h4">Pending Invitations</Text>

        {isUnavailableOffline(invitationsQuery) ? (
          <Text variant="body-2" color="muted">
            Pending invitations will load when you&rsquo;re back online.
          </Text>
        ) : invitationsLoading ? (
          <Text variant="body-2" color="muted">
            Loading invitations...
          </Text>
        ) : !invitations || invitations.length === 0 ? (
          <EmptyState size="sm">
            <EmptyStateTitle>No pending invitations</EmptyStateTitle>
            <EmptyStateDescription>
              Invite members to your workspace to start collaborating.
            </EmptyStateDescription>
          </EmptyState>
        ) : (
          <Stack gap="r5">
            {invitations.map((invitation) => (
              <Stack key={invitation.id} gap="r6">
                <Row justify="between" align="center" className="py-r5">
                  <Row gap="r4" align="center">
                    <Text variant="body-2">{invitation.email}</Text>
                    <Badge variant={getRoleBadgeVariant(invitation.role)}>
                      {ROLE_LABELS[invitation.role]}
                    </Badge>
                    <Text variant="body-3" color="muted">
                      Sent{" "}
                      {invitation.createdAt
                        ? new Date(invitation.createdAt).toLocaleDateString()
                        : "—"}
                    </Text>
                  </Row>
                  {canManageWorkspace && (
                    <Row gap="r6" align="center">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={copyingLinkId === invitation.id || onlineOnly.disabled}
                        title={onlineOnly.title}
                        onClick={() => void handleCopyInviteLink(invitation.id)}
                        aria-label={`Copy invite link for ${invitation.email ?? "invitation"}`}
                      >
                        {copiedLinkId === invitation.id ? (
                          <>
                            <Check size={14} aria-hidden="true" className="mr-r6" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Link2 size={14} aria-hidden="true" className="mr-r6" />
                            {copyingLinkId === invitation.id ? "Copying..." : "Copy link"}
                          </>
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRevokeInvitation(invitation.id)}
                        disabled={onlineOnly.disabled}
                        title={onlineOnly.title}
                      >
                        Revoke
                      </Button>
                    </Row>
                  )}
                </Row>
                {copyFallbackUrl?.invitationId === invitation.id && (
                  <Stack gap="r6" className="pb-r5">
                    <Text variant="body-3" color="muted">
                      Couldn&apos;t copy automatically — select and copy this link:
                    </Text>
                    <Input
                      readOnly
                      value={copyFallbackUrl.url}
                      aria-label={`Invite link for ${invitation.email ?? "invitation"}`}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </Stack>
                )}
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>

      {canManageWorkspace && (
        <>
          <InviteMemberDialog
            open={inviteDialogOpen}
            onClose={() => setInviteDialogOpen(false)}
            inviteEmail={inviteEmail}
            onInviteEmailChange={setInviteEmail}
            inviteRole={inviteRole}
            onInviteRoleChange={setInviteRole}
            canGrantAdmin={isWorkspaceOwner}
            inviting={inviting}
            inviteError={inviteError}
            onSubmit={(e) => void handleInvite(e)}
          />

          <ChangeRoleDialog
            open={roleDialogOpen}
            onClose={() => {
              setRoleDialogOpen(false);
              setSelectedMember(null);
            }}
            selectedMember={selectedMember}
            canGrantAdmin={isWorkspaceOwner}
            newRole={newRole}
            onNewRoleChange={setNewRole}
            updatingRole={updatingRole}
            roleError={roleError}
            onSubmit={() => void handleChangeRole()}
          />

          <RemoveMemberDialog
            open={memberPendingRemoval !== null}
            onClose={() => {
              if (!removing) {
                setMemberPendingRemoval(null);
              }
            }}
            onConfirm={() => void handleRemoveMember()}
            removing={removing}
            memberName={memberPendingRemoval?.user.name ?? ""}
            memberEmail={memberPendingRemoval?.user.email ?? ""}
            workspaceName={workspace.name}
          />
        </>
      )}
    </Container>
  );
}
