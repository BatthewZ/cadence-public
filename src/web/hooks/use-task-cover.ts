import type { TaskDetail } from "@/shared/types/api";
import { useToast } from "@/web/components/ui/ToastContext";
import { useCoverChange } from "@/web/hooks/use-cover-change";
import { resolveCoverDisplay } from "@/web/hooks/use-project-cover";
import { editTask } from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";

interface UseTaskCoverOptions {
  task: TaskDetail;
  workspaceId: string;
}

export function useTaskCover({ task, workspaceId }: UseTaskCoverOptions) {
  const { toast } = useToast();
  const edit = useWrite(editTask);
  const changes = useCoverChange({ task, workspaceId });

  return {
    ...resolveCoverDisplay(task.coverImageKey, task.coverUnsplash),
    ...changes,
    handleCoverPositionChange: async (coverImagePosition: number) => {
      await edit({ task, workspaceId, fields: { coverImagePosition } }, () =>
        toast("Failed to update cover position", { variant: "error" })
      );
    },
  };
}
