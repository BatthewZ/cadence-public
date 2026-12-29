import type { FormEvent } from "react";

import type { ProjectMember } from "@/shared/types/api";
import type { ProjectRole } from "@/shared/types/roles";
import { Row, Stack } from "@/web/components/layout";
import { Alert, Button, Dialog, Text } from "@/web/components/ui";

import { ProjectRoleField } from "./ProjectRoleField";

export function ChangeRoleDialog({
  open,
  onClose,
  member,
  newRole,
  onNewRoleChange,
  updating,
  error,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  member: ProjectMember | null;
  newRole: ProjectRole;
  onNewRoleChange: (value: ProjectRole) => void;
  updating: boolean;
  error: string | null;
  onSubmit: () => void;
}) {
  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit();
  }

  return (
    <Dialog open={open} onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <Stack gap="r4">
          <Text variant="h5">Change Role</Text>
          <Text variant="body-2" color="secondary">
            Change the project role of <strong>{member?.user.name}</strong>.
          </Text>

          <ProjectRoleField
            id="change-proj-role"
            label="New Role"
            value={newRole}
            onChange={onNewRoleChange}
          />

          {error && <Alert variant="error">{error}</Alert>}

          <Row gap="r4" justify="end">
            <Button variant="ghost" size="md" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={updating}>
              {updating ? "Updating..." : "Update Role"}
            </Button>
          </Row>
        </Stack>
      </form>
    </Dialog>
  );
}
