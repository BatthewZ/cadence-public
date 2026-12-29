import { ArrowRight, Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { type NavigateFunction } from "react-router-dom";

import { type Notification } from "@/web/components/notification/NotificationPanel";
import { type OnlineOnly } from "@/web/components/sync/use-online-only";
import { type useNotificationMutations } from "@/web/hooks/use-notification-mutations";

export interface NotificationActionsContext {
  pendingInvitationIds: Set<string>;
  isAccepting: boolean;
  acceptInvitation: (invitationId: string) => void;
  dismissInvitation: (invitationId: string) => void;
  slugMap: Map<string, string>;
  markReadMutation: ReturnType<typeof useNotificationMutations>["markReadMutation"];
  navigate: NavigateFunction;
  onlineOnly: OnlineOnly;
}

export function renderNotificationActions(
  n: Notification,
  ctx: NotificationActionsContext
): ReactNode | undefined {
  const {
    pendingInvitationIds,
    isAccepting,
    acceptInvitation,
    dismissInvitation,
    slugMap,
    markReadMutation,
    navigate,
    onlineOnly,
  } = ctx;
  const markRead = (notification: Notification) => {
    if (!notification.read && onlineOnly.online) markReadMutation.mutate(notification.id);
  };

  if (n.type === "invitation_received" && n.invitationId) {
    const invitationId = n.invitationId;
    if (pendingInvitationIds.has(invitationId)) {
      return (
        <>
          <button
            type="button"
            className="notification-action-btn"
            data-variant="primary"
            disabled={isAccepting || onlineOnly.disabled}
            title={onlineOnly.title}
            onClick={() => acceptInvitation(invitationId)}
          >
            <Check size={12} />
            Accept
          </button>
          <button
            type="button"
            className="notification-action-btn"
            onClick={() => dismissInvitation(invitationId)}
          >
            <X size={12} />
            Dismiss
          </button>
        </>
      );
    }
  }

  if (
    (n.type === "task_assigned" ||
      n.type === "task_completed" ||
      n.type === "task_comment_mention") &&
    n.taskId &&
    n.projectId &&
    n.workspaceId
  ) {
    const slug = slugMap.get(n.workspaceId);
    if (slug) {
      return (
        <button
          type="button"
          className="notification-action-btn"
          onClick={() => {
            markRead(n);
            void navigate(`/w/${slug}/projects/${n.projectId}/board?task=${n.taskId}`);
          }}
        >
          View task
          <ArrowRight size={12} />
        </button>
      );
    }
  }

  if (n.type === "project_member_added" && n.projectId && n.workspaceId) {
    const slug = slugMap.get(n.workspaceId);
    if (slug) {
      return (
        <button
          type="button"
          className="notification-action-btn"
          onClick={() => {
            markRead(n);
            void navigate(`/w/${slug}/projects/${n.projectId}/board`);
          }}
        >
          View project
          <ArrowRight size={12} />
        </button>
      );
    }
  }

  return undefined;
}
