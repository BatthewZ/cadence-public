import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { Notification } from "@/web/components/notification/NotificationPanel";
import { api } from "@/web/lib/api/client";
import { unreadCountQuery } from "@/web/lib/queries";
import { queryKeys } from "@/web/lib/query-keys";

interface NotificationsPage {
  notifications: Notification[];
  nextCursor: string | null;
}

type FlatListData = { notifications: Notification[] };
type InfiniteListData = { pages: NotificationsPage[]; pageParams: unknown[] };

export function useNotificationMutations(opts?: { infiniteListFilter?: { unreadOnly: boolean } }) {
  const qc = useQueryClient();
  const infiniteKey =
    opts?.infiniteListFilter != null ? queryKeys.notifications.list(opts.infiniteListFilter) : null;

  function invalidateAll() {
    void qc.invalidateQueries({ queryKey: queryKeys.notifications.unreadCount });
    void qc.invalidateQueries({ queryKey: queryKeys.notifications.list() });
  }

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/api/notifications/${id}/read`, {}),
    onMutate: async (id) => {
      const capturedInfiniteKey = infiniteKey;
      await qc.cancelQueries({ queryKey: queryKeys.notifications.all });
      const previousFlatList = qc.getQueryData<FlatListData>(queryKeys.notifications.list());
      const previousCount = qc.getQueryData(unreadCountQuery().queryKey);
      const previousInfinite = capturedInfiniteKey
        ? qc.getQueryData<InfiniteListData>(capturedInfiniteKey)
        : undefined;

      let wasAlreadyRead = false;
      if (previousFlatList) {
        wasAlreadyRead = previousFlatList.notifications.find((n) => n.id === id)?.read ?? false;
      } else if (previousInfinite) {
        for (const page of previousInfinite.pages) {
          const found = page.notifications.find((n) => n.id === id);
          if (found) {
            wasAlreadyRead = found.read;
            break;
          }
        }
      }

      qc.setQueryData<FlatListData>(queryKeys.notifications.list(), (old) =>
        old
          ? {
              notifications: old.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
            }
          : old
      );

      if (capturedInfiniteKey) {
        qc.setQueryData<InfiniteListData>(capturedInfiniteKey, (old) =>
          old
            ? {
                ...old,
                pages: old.pages.map((page) => ({
                  ...page,
                  notifications: page.notifications.map((n) =>
                    n.id === id ? { ...n, read: true } : n
                  ),
                })),
              }
            : old
        );
      }

      if (!wasAlreadyRead) {
        qc.setQueryData(unreadCountQuery().queryKey, (old) =>
          old ? { count: Math.max(0, old.count - 1) } : old
        );
      }

      return { previousFlatList, previousCount, previousInfinite, capturedInfiniteKey };
    },
    onError: (_err, _id, context) => {
      if (context?.previousFlatList)
        qc.setQueryData(queryKeys.notifications.list(), context.previousFlatList);
      if (context?.previousCount)
        qc.setQueryData(unreadCountQuery().queryKey, context.previousCount);
      if (context?.previousInfinite && context.capturedInfiniteKey)
        qc.setQueryData(context.capturedInfiniteKey, context.previousInfinite);
    },
    onSettled: invalidateAll,
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => api.post("/api/notifications/mark-all-read", {}),
    onMutate: async () => {
      const capturedInfiniteKey = infiniteKey;
      await qc.cancelQueries({ queryKey: queryKeys.notifications.all });
      const previousFlatList = qc.getQueryData<FlatListData>(queryKeys.notifications.list());
      const previousCount = qc.getQueryData(unreadCountQuery().queryKey);
      const previousInfinite = capturedInfiniteKey
        ? qc.getQueryData<InfiniteListData>(capturedInfiniteKey)
        : undefined;

      qc.setQueryData<FlatListData>(queryKeys.notifications.list(), (old) =>
        old ? { notifications: old.notifications.map((n) => ({ ...n, read: true })) } : old
      );

      if (capturedInfiniteKey) {
        qc.setQueryData<InfiniteListData>(capturedInfiniteKey, (old) =>
          old
            ? {
                ...old,
                pages: old.pages.map((page) => ({
                  ...page,
                  notifications: page.notifications.map((n) => ({ ...n, read: true })),
                })),
              }
            : old
        );
      }

      qc.setQueryData(unreadCountQuery().queryKey, () => ({ count: 0 }));

      return { previousFlatList, previousCount, previousInfinite, capturedInfiniteKey };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousFlatList)
        qc.setQueryData(queryKeys.notifications.list(), context.previousFlatList);
      if (context?.previousCount)
        qc.setQueryData(unreadCountQuery().queryKey, context.previousCount);
      if (context?.previousInfinite && context.capturedInfiniteKey)
        qc.setQueryData(context.capturedInfiniteKey, context.previousInfinite);
    },
    onSettled: invalidateAll,
  });

  return { markReadMutation, markAllReadMutation };
}
