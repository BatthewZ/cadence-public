import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/web/components/ui/ToastContext";
import { api, apiErrorMessage } from "@/web/lib/api/client";
import { pendingInvitationsQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

export function useInvitationActions() {
  const qc = useQueryClient();
  const { toast } = useToast();

  const acceptMutation = useMutation({
    mutationFn: (invitationId: string) =>
      api.post<{ ok: boolean; workspaceId: string }>("/api/invitations/accept", { invitationId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.workspaces.all });
      void qc.invalidateQueries({ queryKey: queryKeys.invitations.pending });
      void qc.invalidateQueries({
        queryKey: queryKeys.notifications.unreadCount,
      });
      void qc.invalidateQueries({
        queryKey: queryKeys.notifications.list(),
      });
      toast("You have joined the workspace!", { variant: "success" });
    },
    onError: (err: unknown) => {
      toast(apiErrorMessage(err, "Failed to accept the invitation."), {
        variant: "error",
      });
    },
  });

  function dismiss(invitationId: string) {
    void qc.setQueryData(pendingInvitationsQuery().queryKey, (old) =>
      old
        ? {
            invitations: old.invitations.filter((i) => i.id !== invitationId),
          }
        : old
    );
    void qc.invalidateQueries({
      queryKey: queryKeys.notifications.list(),
    });
  }

  return {
    accept: acceptMutation.mutate,
    dismiss,
    isAccepting: acceptMutation.isPending,
  };
}
