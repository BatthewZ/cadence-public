import { useQuery } from "@tanstack/react-query";

import { projectLabelsQuery } from "@/web/lib/queries";

export function useLabels(projectId: string) {
  return useQuery(projectLabelsQuery(projectId));
}
