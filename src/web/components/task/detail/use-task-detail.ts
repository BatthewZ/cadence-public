import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import type { TaskDetail } from "@/shared/types/api";
import { isUnavailableOffline } from "@/web/components/sync/use-online-only";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { useTaskCommentActions } from "@/web/hooks/use-task-comment-actions";
import { useTaskCover } from "@/web/hooks/use-task-cover";
import { useTaskDetailActions } from "@/web/hooks/use-task-detail-actions";
import { useTaskEditing } from "@/web/hooks/use-task-editing";
import { useTaskSubtasks } from "@/web/hooks/use-task-subtasks";
import { useSession } from "@/web/lib/auth/auth-client";
import { projectTaskGroupsQuery, taskQuery } from "@/web/lib/queries";

import { onlyChanged, useTaskDrafts } from "./task-drafts";
import type { TaskGroupsState } from "./TaskDetailProperties";

function useTaskGroups(projectId: string): TaskGroupsState {
  const result = useQuery(projectTaskGroupsQuery(projectId));
  if (result.data) return result.data.taskGroups;
  if (isUnavailableOffline(result)) return "offline";
  return result.isError ? "failed" : "loading";
}

interface UseTaskDetailOptions {
  loaded: TaskDetail;
  onDeleted: () => void;
}

export function useTaskDetail({ loaded, onDeleted }: UseTaskDetailOptions) {
  // Not only in the parent: a hook that re-renders this to show its edit at once must read it here.
  const task = useQuery(taskQuery(loaded.id)).data?.task ?? loaded;
  const { workspace } = useWorkspace();
  const currentUser = useSession().data?.user;
  const drafts = useTaskDrafts(currentUser?.id ?? "", task.id);
  const [, changeDrafts] = drafts;
  const shared = { task, workspaceId: workspace.id };

  useEffect(() => () => changeDrafts(onlyChanged), [changeDrafts]);

  return {
    task,
    workspaceId: workspace.id,
    currentUserId: currentUser?.id,
    permissions: useProjectPermissions(task.projectId),
    taskGroups: useTaskGroups(task.projectId),
    editing: useTaskEditing({ ...shared, drafts }),
    actions: useTaskDetailActions({ ...shared, onDeleted }),
    subtasks: useTaskSubtasks({ ...shared, drafts }),
    comments: useTaskCommentActions({ ...shared, currentUser, drafts }),
    cover: useTaskCover(shared),
  };
}
