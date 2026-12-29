import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Bell, CheckSquare, FolderKanban, LayoutDashboard, Plus, Users } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useMemo } from "react";
import { Link } from "react-router-dom";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import { UserMenu } from "@/web/components/shell/UserMenu";
import { type LoadStatus, NEEDS_CONNECTION_HINT } from "@/web/components/sync/use-online-only";
import { AppShell } from "@/web/components/ui/AppShell";
import { Text } from "@/web/components/ui/Text";
import { Tooltip } from "@/web/components/ui/Tooltip";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { useDndSensors } from "@/web/hooks/use-dnd-sensors";
import { PROJECT_CREATION_DENIED_HINT, useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { getIconComponent } from "@/web/lib/icon-map";
import { useOnline } from "@/web/lib/offline/hooks";
import { reorderProject } from "@/web/lib/writes/projects";
import { useWrite } from "@/web/lib/writes/use-write";

import { SortableProjectItem } from "./SortableProjectItem";

export const SIDEBAR_PROJECT_LIMIT = 8;

interface SidebarNavProps {
  basePath: string;
  favoriteProjects: WorkspaceProject[];
  visibleProjects: WorkspaceProject[];
  projectsStatus: LoadStatus;
  retryProjects: () => void;
  activeProjects: WorkspaceProject[];
  showAllProjects: boolean;
  setShowAllProjects: Dispatch<SetStateAction<boolean>>;
  setCreateDialogOpen: Dispatch<SetStateAction<boolean>>;
  isFavorite: (projectId: string) => boolean;
  toggleFavorite: (projectId: string) => void;
}

export function SidebarNav({
  basePath,
  favoriteProjects,
  visibleProjects,
  projectsStatus,
  retryProjects,
  activeProjects,
  showAllProjects,
  setShowAllProjects,
  setCreateDialogOpen,
  isFavorite,
  toggleFavorite,
}: SidebarNavProps) {
  const reorder = useWrite(reorderProject);
  const { canCreateProject } = useWorkspacePermissions();
  const online = useOnline();
  const createDisabled = !canCreateProject || !online;
  const createHint = !canCreateProject
    ? PROJECT_CREATION_DENIED_HINT
    : online
      ? "Create project"
      : NEEDS_CONNECTION_HINT;

  const sensors = useDndSensors();

  const sortedVisibleProjects = useMemo(
    () =>
      [...visibleProjects].sort((a, b) => {
        if (!a.position && !b.position) return 0;
        if (!a.position) return 1;
        if (!b.position) return -1;
        return a.position < b.position ? -1 : a.position > b.position ? 1 : 0;
      }),
    [visibleProjects]
  );

  const projectIds = useMemo(() => sortedVisibleProjects.map((p) => p.id), [sortedVisibleProjects]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = sortedVisibleProjects.findIndex((p) => p.id === active.id);
      const newIndex = sortedVisibleProjects.findIndex((p) => p.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(sortedVisibleProjects, oldIndex, newIndex);
      const above = newIndex > 0 ? reordered[newIndex - 1] : null;
      const below = newIndex < reordered.length - 1 ? reordered[newIndex + 1] : null;
      const position = generateKeyBetween(above?.position ?? null, below?.position ?? null);
      void reorder({ project: sortedVisibleProjects[oldIndex], position });
    },
    [sortedVisibleProjects, reorder]
  );

  return (
    <>
      <AppShell.SidebarSection>
        <AppShell.SidebarLink to={`${basePath}/dashboard`} icon={LayoutDashboard}>
          Dashboard
        </AppShell.SidebarLink>
        <AppShell.SidebarLink to={`${basePath}/my-tasks`} icon={CheckSquare}>
          My Tasks
        </AppShell.SidebarLink>
        <AppShell.SidebarLink to={`${basePath}/notifications`} icon={Bell}>
          Notifications
        </AppShell.SidebarLink>
        <AppShell.SidebarLink to={`${basePath}/settings/members`} icon={Users}>
          Members
        </AppShell.SidebarLink>
      </AppShell.SidebarSection>

      {favoriteProjects.length > 0 && (
        <AppShell.SidebarSection>
          <div className="flex items-center justify-between px-3 py-1">
            <Text
              variant="body-3"
              weight="semibold"
              color="muted"
              className="uppercase tracking-wider text-[0.6875rem]"
            >
              Favorites
            </Text>
          </div>
          {favoriteProjects.map((project) => (
            <AppShell.SidebarLink
              key={`fav-${project.id}`}
              to={`${basePath}/projects/${project.id}`}
              icon={getIconComponent(project.icon) ?? FolderKanban}
            >
              {project.name}
            </AppShell.SidebarLink>
          ))}
        </AppShell.SidebarSection>
      )}

      <AppShell.SidebarSection className="min-h-0 flex flex-col">
        <div className="flex items-center justify-between px-3 py-1">
          <Link
            to={`${basePath}/projects`}
            className="uppercase tracking-wider text-[0.6875rem] font-semibold text-fg-muted hover:text-fg-primary transition-colors"
          >
            Projects
          </Link>
          <Tooltip content={createHint}>
            <span className={`inline-flex ${createDisabled ? "cursor-not-allowed" : ""}`}>
              <button
                type="button"
                onClick={() => setCreateDialogOpen(true)}
                disabled={createDisabled}
                className="inline-flex items-center justify-center size-5 rounded hover:bg-surface-2 text-fg-muted hover:text-fg-primary transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted"
                aria-label="Create project"
              >
                <Plus size={14} />
              </button>
            </span>
          </Tooltip>
        </div>
        <ListNotice
          what="Projects"
          status={projectsStatus}
          retry={retryProjects}
          className="mx-3 my-1 p-r5 text-body-3"
        />
        <div className="overflow-y-none flex-1">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
              {sortedVisibleProjects.map((project) => (
                <SortableProjectItem
                  key={project.id}
                  project={project}
                  basePath={basePath}
                  isFavorite={isFavorite(project.id)}
                  onToggleFavorite={toggleFavorite}
                />
              ))}
            </SortableContext>
          </DndContext>
          {activeProjects.length > SIDEBAR_PROJECT_LIMIT && (
            <button
              type="button"
              onClick={() => setShowAllProjects((prev) => !prev)}
              className="w-full px-3 py-1.5 text-left text-body-3 text-fg-muted hover:text-fg-primary transition-colors"
            >
              {showAllProjects ? "Show less" : `Show all (${activeProjects.length})`}
            </button>
          )}
        </div>
      </AppShell.SidebarSection>

      <AppShell.SidebarSection className="mt-auto">
        <UserMenu />
      </AppShell.SidebarSection>
    </>
  );
}
