import { UserCog, UserMinus } from "lucide-react";

import { ROLE_LABELS } from "@/shared/types/roles";
import { Row } from "@/web/components/layout";
import type { OnlineOnly } from "@/web/components/sync/use-online-only";
import { Avatar, Badge, Button, type ColumnDef, DropdownMenu, Text } from "@/web/components/ui";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { getRoleBadgeVariant } from "@/web/util/role-display";

function canRemoveMember(row: WorkspaceMember, isWorkspaceOwner: boolean): boolean {
  if (row.role === "owner") return false;
  return isWorkspaceOwner || row.role !== "admin";
}

function canChangeMemberRole(row: WorkspaceMember, isWorkspaceOwner: boolean): boolean {
  return isWorkspaceOwner && row.role !== "owner";
}

export function getMemberColumns({
  canManageWorkspace,
  isWorkspaceOwner,
  onChangeRole,
  onRemoveMember,
  onlineOnly,
}: {
  canManageWorkspace: boolean;
  isWorkspaceOwner: boolean;
  onChangeRole: (member: WorkspaceMember) => void;
  onRemoveMember: (member: WorkspaceMember) => void;
  onlineOnly: OnlineOnly;
}): ColumnDef<WorkspaceMember>[] {
  return [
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
      className: "hidden md:table-cell",
      render: (row) => (
        <Text variant="body-2" color="secondary" className="truncate max-w-48">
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
      key: "joinedAt",
      header: "Joined",
      className: "hidden sm:table-cell",
      render: (row) => (
        <Text variant="body-3" color="muted">
          {row.joinedAt ? new Date(row.joinedAt).toLocaleDateString() : "-"}
        </Text>
      ),
    },
    ...(canManageWorkspace
      ? [
          {
            key: "actions",
            header: "",
            width: 48,
            align: "right" as const,
            render: (row: WorkspaceMember) => {
              const showChangeRole = canChangeMemberRole(row, isWorkspaceOwner);
              const showRemove = canRemoveMember(row, isWorkspaceOwner);

              if (!showChangeRole && !showRemove) return null;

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
                        onSelect={() => {
                          onChangeRole(row);
                        }}
                      >
                        Change Role
                      </DropdownMenu.Item>
                    )}
                    {showRemove && (
                      <DropdownMenu.Item
                        index={removeIndex}
                        variant="danger"
                        icon={<UserMinus size={14} />}
                        onSelect={() => {
                          onRemoveMember(row);
                        }}
                      >
                        Remove
                      </DropdownMenu.Item>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu>
              );
            },
          } satisfies ColumnDef<WorkspaceMember>,
        ]
      : []),
  ];
}
