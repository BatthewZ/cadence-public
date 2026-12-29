import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { api } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";
import type { CommentsPage } from "@/web/lib/writes/comments";

export function useTaskComments(taskId: string, options?: { enabled?: boolean }) {
  const query = useInfiniteQuery<CommentsPage>({
    queryKey: queryKeys.tasks.comments(taskId),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "20" });
      if (pageParam) params.set("cursor", pageParam as string);
      return api.get<CommentsPage>(`/api/tasks/${taskId}/comments?${params.toString()}`, {
        signal,
      });
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialPageParam: undefined as string | undefined,
    enabled: options?.enabled,
  });

  const comments = useMemo(() => query.data?.pages.flatMap((p) => p.comments) ?? [], [query.data]);

  return {
    comments,
    isLoading: query.isLoading,
    isError: query.isError,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
  };
}
