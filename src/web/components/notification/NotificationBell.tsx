import { useQuery } from "@tanstack/react-query";
import { Bell, WifiOff } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { Popover } from "@/web/components/ui/Popover";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useNotificationMutations } from "@/web/hooks/use-notification-mutations";
import { api } from "@/web/lib/api/client";
import { useOnline } from "@/web/lib/offline/hooks";
import { jitteredInterval } from "@/web/lib/poll-interval";
import { unreadCountQuery, workspacesQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

import { type Notification, NotificationPanel } from "./NotificationPanel";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { workspace } = useWorkspace();
  const { markReadMutation, markAllReadMutation } = useNotificationMutations();
  const online = useOnline();

  const { data: countData } = useQuery({
    ...unreadCountQuery(),
    refetchInterval: jitteredInterval(30_000),
    staleTime: 15_000,
  });

  const { data: listData, isLoading } = useQuery({
    queryKey: queryKeys.notifications.list(),
    queryFn: () => api.get<{ notifications: Notification[] }>("/api/notifications?limit=30"),
    enabled: open,
  });

  const { data: wsData } = useQuery({
    ...workspacesQuery(),
    enabled: open,
  });

  const slugMap = useMemo(
    () => new Map((wsData?.workspaces ?? []).map((ws) => [ws.id, ws.slug])),
    [wsData]
  );

  const unreadCount = countData?.count ?? 0;
  const notifications = listData?.notifications ?? [];

  const handleNavigate = useCallback(
    (n: Notification) => {
      setOpen(false);

      const resolveSlug = (workspaceId: string | null | undefined): string => {
        if (workspaceId) {
          const slug = slugMap.get(workspaceId);
          if (slug) return slug;
        }
        return workspace.slug;
      };

      if (n.taskId && n.projectId) {
        const slug = resolveSlug(n.workspaceId);
        void navigate(`/w/${slug}/projects/${n.projectId}/board?task=${n.taskId}`);
      } else if (n.invitationId) {
        void navigate("/workspaces");
      } else if (n.projectId) {
        const slug = resolveSlug(n.workspaceId);
        void navigate(`/w/${slug}/projects/${n.projectId}/board`);
      }
    },
    [navigate, slugMap, workspace.slug]
  );

  return (
    <Popover open={open} onOpenChange={setOpen} placement="bottom-end" offset={4}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="notification-bell"
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        >
          <Bell size={20} />
          {unreadCount > 0 && (
            <span className="notification-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Content>
        {online || listData ? (
          <NotificationPanel
            notifications={notifications}
            isLoading={isLoading}
            onMarkAllRead={() => markAllReadMutation.mutate()}
            onMarkRead={(id) => {
              if (online) markReadMutation.mutate(id);
            }}
            onNavigate={handleNavigate}
            onClose={() => setOpen(false)}
            hasUnread={online && unreadCount > 0}
            viewAllHref={`/w/${workspace.slug}/notifications`}
          />
        ) : (
          <div className="notification-panel">
            <div className="notification-panel-header">
              <span className="notification-panel-header-title">Notifications</span>
            </div>
            <div className="notification-panel-empty" role="status">
              <WifiOff size={32} className="notification-panel-empty-icon" />
              <span className="notification-panel-empty-text">
                Notifications need a connection.
              </span>
            </div>
          </div>
        )}
      </Popover.Content>
    </Popover>
  );
}
