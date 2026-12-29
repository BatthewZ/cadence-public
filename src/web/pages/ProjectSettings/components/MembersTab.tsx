import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserCog, UserMinus } from "lucide-react";
import { type FormEvent, useState } from "react";

import type { ProjectMember } from "@/shared/types/api";
import { type ProjectRole, ROLE_LABELS } from "@/shared/types/roles";
import { Field, Label, Select } from "@/web/components/form";
import { Row, Stack } from "@/web/components/layout";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import { loadStatus, useOnlineOnly } from "@/web/components/sync/use-online-only";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  type ColumnDef,
  DataTable,
  Dialog,
  DropdownMenu,
  Text,
} from "@/web/components/ui";
import type { useToast } from "@/web/components/ui/ToastContext";
import { type useProject } from "@/web/contexts/ProjectContext";
import { api } from "@/web/lib/api/client";
import { useSession } from "@/web/lib/auth/auth-client";
import { projectMembersQuery, workspaceMembersQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";
import { getRoleBadgeVariant } from "@/web/util/role-display";

import { ChangeRoleDialog } from "./ChangeRoleDialog";
import { ProjectRoleField } from "./ProjectRoleField";
import type { AddProjectMemberInput } from "./types";

export function MembersTab({
  projectId,
  project,
  refetch,
  toast,
}: {
  projectId: string;
  project: ReturnType<typeof useProject>["project"];
  refetch: () => void;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [addRole, setAddRole] = useState<ProjectRole>("member");
  const [roleMember, setRoleMember] = useState<ProjectMember | null>(null);
  const [newRole, setNewRole] = useState<ProjectRole>("member");
  const onlineOnly = useOnlineOnly();

  const { data: session } = useSession();
  const currentUserId = session?.user?.id;

  const workspaceId = project?.workspaceId ?? "";
  const workspaceMembersList = useQuery({
    ...workspaceMembersQuery(workspaceId),
    enabled: !!workspaceId,
  });
  const workspaceMembers = (workspaceMembersList.data?.members ?? []).map((m) => ({
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
  }));

  const projectMembersList = useQuery({
    ...projectMembersQuery(projectId),
    enabled: !!projectId,
  });
  const members = projectMembersList.data?.members ?? [];
  const membersStatus = loadStatus(projectMembersList);

  const qc = useQueryClient();
  const {
    mutateAsync: addMember,
    isPending: adding,
    error: addErrorObj,
  } = useMutation({
    mutationFn: (input: AddProjectMemberInput) =>
      api.post<unknown>(`/api/projects/${projectId}/members`, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects.members(projectId) });
    },
  });
  const addError = addErrorObj?.message ?? null;

  const {
    mutateAsync: updateMemberRole,
    isPending: updatingRole,
    error: roleErrorObj,
    reset: resetRoleError,
  } = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: ProjectRole }) =>
      api.patch<unknown>(`/api/projects/${projectId}/members/${userId}`, { role }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects.members(projectId) });
    },
  });
  const roleError = roleErrorObj?.message ?? null;

  const columns: ColumnDef<ProjectMember>[] = [
    {
      key: "name",
      header: "Member",
      render: (row) => (
        <Row gap="r5" align="center">
          <Avatar src={row.user.image} name={row.user.name} size="sm" />
          <Text variant="body-2" weight="semibold">
            {row.user.name}
          </Text>
        </Row>
      ),
    },
    {
      key: "email",
      header: "Email",
      render: (row) => (
        <Text variant="body-2" color="secondary">
          {row.user.email}
        </Text>
      ),
    },
    {
      key: "role",
      header: "Role",
      render: (row) => (
        <Badge variant={getRoleBadgeVariant(row.role)}>{ROLE_LABELS[row.role]}</Badge>
      ),
    },
    {
      key: "addedAt",
      header: "Joined",
      render: (row) => (
        <Text variant="body-3" color="muted">
          {new Date(row.addedAt).toLocaleDateString()}
        </Text>
      ),
    },
    {
      key: "actions",
      header: "",
      width: 48,
      align: "right",
      render: (row) => {
        const showChangeRole = row.userId !== currentUserId;

        const removeIndex = showChangeRole ? 1 : 0;

        return (
          <DropdownMenu>
            <DropdownMenu.Trigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Actions for ${row.user.name}`}
                disabled={onlineOnly.disabled}
                title={onlineOnly.title}
              >
                ...
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              {showChangeRole && (
                <DropdownMenu.Item
                  index={0}
                  icon={<UserCog size={14} />}
                  onSelect={() => openRoleDialog(row)}
                >
                  Change Role
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                index={removeIndex}
                variant="danger"
                icon={<UserMinus size={14} />}
                onSelect={() => void handleRemoveMember(row.userId)}
              >
                Remove
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        );
      },
    },
  ];

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedUserId) return;

    try {
      await addMember({ userId: selectedUserId, role: addRole });
      toast("Member added to project.", { variant: "success" });
      setAddDialogOpen(false);
      setSelectedUserId("");
      setAddRole("member");
      refetch();
    } catch {
      // the mutation holds the error, and the form shows it.
    }
  }

  function openRoleDialog(member: ProjectMember) {
    resetRoleError();
    setRoleMember(member);
    setNewRole(member.role);
  }

  async function handleChangeRole() {
    if (!roleMember) return;

    try {
      await updateMemberRole({ userId: roleMember.userId, role: newRole });
      toast(`${roleMember.user.name}'s role is now ${ROLE_LABELS[newRole]}.`, {
        variant: "success",
      });
      setRoleMember(null);
    } catch {
      // the mutation holds the error, and the form shows it.
    }
  }

  async function handleRemoveMember(userId: string) {
    try {
      await api.delete(`/api/projects/${projectId}/members/${userId}`);
      toast("Member removed.", { variant: "success" });
      void qc.invalidateQueries({ queryKey: queryKeys.projects.members(projectId) });
    } catch {
      toast("Failed to remove member.", { variant: "error" });
    }
  }

  const existingUserIds = new Set(members.map((m) => m.userId));
  const availableMembers = workspaceMembers.filter((m) => !existingUserIds.has(m.userId));

  return (
    <>
      <Row justify="between" align="center">
        <Text variant="body-2" color="secondary">
          {membersStatus === "ready" &&
            `${members.length} ${members.length === 1 ? "member" : "members"}`}
        </Text>
        <Button
          variant="primary"
          size="md"
          onClick={() => setAddDialogOpen(true)}
          disabled={onlineOnly.disabled}
          title={onlineOnly.title}
        >
          Add Member
        </Button>
      </Row>

      <ListNotice
        what="Members"
        status={membersStatus}
        retry={() => void projectMembersList.refetch()}
      />
      {(membersStatus === "ready" || membersStatus === "loading") && (
        <DataTable
          data={members}
          columns={columns}
          rowKey={(row) => row.id}
          loading={membersStatus === "loading"}
        />
      )}

      <ChangeRoleDialog
        open={roleMember !== null}
        onClose={() => setRoleMember(null)}
        member={roleMember}
        newRole={newRole}
        onNewRoleChange={setNewRole}
        updating={updatingRole}
        error={roleError}
        onSubmit={() => void handleChangeRole()}
      />

      <Dialog open={addDialogOpen} onClose={() => setAddDialogOpen(false)}>
        <form onSubmit={(e) => void handleAddMember(e)}>
          <Stack gap="r4">
            <Text variant="h5">Add Member</Text>

            <Field>
              <Label htmlFor="add-proj-member">Select Workspace Member</Label>
              <Select
                id="add-proj-member"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
              >
                <option value="">Select a member...</option>
                {availableMembers.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name} ({member.email})
                  </option>
                ))}
              </Select>
              <ListNotice
                what="Workspace members"
                status={loadStatus(workspaceMembersList)}
                retry={() => void workspaceMembersList.refetch()}
              />
            </Field>

            <ProjectRoleField id="add-proj-role" value={addRole} onChange={setAddRole} />

            {addError && <Alert variant="error">{addError}</Alert>}

            <Row gap="r4" justify="end">
              <Button
                variant="ghost"
                size="md"
                type="button"
                onClick={() => setAddDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={adding || onlineOnly.disabled}
                title={onlineOnly.title}
              >
                {adding ? "Adding..." : "Add Member"}
              </Button>
            </Row>
          </Stack>
        </form>
      </Dialog>
    </>
  );
}
