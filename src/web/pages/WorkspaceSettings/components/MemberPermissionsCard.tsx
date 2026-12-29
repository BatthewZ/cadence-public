import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";

import type { WorkspacePolicyPatch } from "@/shared/schemas/workspace";
import { Label } from "@/web/components/form";
import { Toggle } from "@/web/components/form/Toggle";
import { Row, Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Card } from "@/web/components/ui/Card";
import { Text } from "@/web/components/ui/Text";
import { useToast } from "@/web/components/ui/ToastContext";
import type { WorkspaceDetail } from "@/web/contexts/WorkspaceContext";
import { api } from "@/web/lib/api/client";
import { workspaceQuery } from "@/web/lib/queries";
import { changeRow, detailIn, rowsIn } from "@/web/lib/writes/cached-rows";

interface MemberPermissionsCardProps {
  workspace: WorkspaceDetail;
}

export function MemberPermissionsCard({ workspace }: MemberPermissionsCardProps) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const detailKey = workspaceQuery(workspace.id).queryKey;
  const onlineOnly = useOnlineOnly();

  const { mutate: updatePolicy, isPending } = useMutation({
    mutationFn: (policy: WorkspacePolicyPatch) =>
      api.patch<{ workspace: WorkspaceDetail }>(`/api/workspaces/${workspace.id}`, { policy }),
    onMutate: async (policy) => {
      await qc.cancelQueries({ queryKey: detailKey });
      return changeRow(
        qc,
        rowsIn<WorkspaceDetail>(detailIn(detailKey, "workspace")),
        workspace.id,
        { policy: { ...workspace.policy, ...policy } }
      );
    },
    onError: (_err, _policy, change) => {
      change?.undo();
      toast("Could not update member permissions.", { variant: "error" });
    },
    onSuccess: () => {
      toast("Member permissions updated.", { variant: "success" });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: detailKey });
    },
  });

  return (
    <Card>
      <Stack gap="r4">
        <Row gap="r5" align="center">
          <ShieldCheck size={18} className="text-accent" />
          <Text variant="h5">Member Permissions</Text>
        </Row>
        <Text variant="body-2" color="secondary">
          Choose what members can do on their own. Owners and admins are never affected by these
          settings.
        </Text>

        <Row justify="between" align="center" gap="r5" className="pt-r3">
          <Stack gap="r6">
            <Label htmlFor="policy-member-project-creation">Members can create projects</Label>
            <Text variant="body-3" color="muted">
              When off, only owners and admins can create new projects or duplicate existing ones.
            </Text>
          </Stack>
          <span title={onlineOnly.title} className="inline-flex">
            <Toggle
              id="policy-member-project-creation"
              checked={workspace.policy.allowMemberProjectCreation}
              disabled={isPending || onlineOnly.disabled}
              onCheckedChange={(next) => updatePolicy({ allowMemberProjectCreation: next })}
              aria-label="Members can create projects"
            />
          </span>
        </Row>
      </Stack>
    </Card>
  );
}
