import { useQuery } from "@tanstack/react-query";

import { savedViewsQuery } from "@/web/lib/queries";

export function useSavedViews(projectId: string) {
  return useQuery(savedViewsQuery(projectId));
}
