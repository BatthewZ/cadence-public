import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import type { UnsplashCoverPayload, UnsplashSearchResponse } from "@/shared/schemas/unsplash";
import { useDebounce } from "@/web/hooks/use-debounce";
import { api } from "@/web/lib/api/client";

const PER_PAGE = 24;

const SEARCH_DEBOUNCE_MS = 300;

export type UnsplashOrientation = "landscape" | "portrait" | "squarish";

export interface UseUnsplashSearchOptions {
  query: string;
  orientation?: UnsplashOrientation;
  enabled?: boolean;
}

export interface UseUnsplashSearchResult {
  results: UnsplashCoverPayload[];
  debouncedQuery: string;
  isCurated: boolean;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  fetchNextPage: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  refetch: () => void;
  totalPages: number;
  total: number;
}

export function useUnsplashSearch({
  query,
  orientation,
  enabled = true,
}: UseUnsplashSearchOptions): UseUnsplashSearchResult {
  const debouncedQuery = useDebounce(query.trim(), SEARCH_DEBOUNCE_MS);
  const isSearch = debouncedQuery.length > 0;

  const result = useInfiniteQuery<
    UnsplashSearchResponse,
    Error,
    { pages: UnsplashSearchResponse[]; pageParams: number[] },
    readonly (string | null)[],
    number
  >({
    queryKey: [
      "unsplash",
      isSearch ? "search" : "curated",
      debouncedQuery,
      orientation ?? null,
    ] as const,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({
        page: String(pageParam),
        perPage: String(PER_PAGE),
      });
      if (isSearch) {
        params.set("query", debouncedQuery);
        if (orientation) params.set("orientation", orientation);
        return api.get<UnsplashSearchResponse>(`/api/unsplash/search?${params.toString()}`);
      }
      return api.get<UnsplashSearchResponse>(`/api/unsplash/curated?${params.toString()}`);
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.totalPages ? lastPage.page + 1 : undefined,
    enabled,
    staleTime: 60_000,
    retry: 0,
  });

  const results = useMemo<UnsplashCoverPayload[]>(
    () => result.data?.pages.flatMap((p) => p.results) ?? [],
    [result.data]
  );

  return {
    results,
    debouncedQuery,
    isCurated: !isSearch,
    isLoading: result.isLoading,
    isError: result.isError,
    error: result.error ?? null,
    fetchNextPage: () => {
      void result.fetchNextPage();
    },
    hasNextPage: result.hasNextPage,
    isFetchingNextPage: result.isFetchingNextPage,
    refetch: () => {
      void result.refetch();
    },
    totalPages: result.data?.pages[0]?.totalPages ?? 0,
    total: result.data?.pages[0]?.total ?? 0,
  };
}
