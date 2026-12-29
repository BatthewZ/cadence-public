import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { api } from "@/web/lib/api/client";

export interface Features {
  unsplash: boolean;
}

interface ConfigResponse {
  features: Features;
}

export function useFeatures(): UseQueryResult<Features, Error> {
  return useQuery<Features, Error>({
    queryKey: ["config", "features"],
    queryFn: async () => {
      const res = await api.get<ConfigResponse>("/api/config");
      return res.features;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}
