import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";

import type { Theme } from "@/shared/types/theme";
import { CommandPalette } from "@/web/components/command-palette/CommandPalette";
import { NotificationBell } from "@/web/components/notification/NotificationBell";
import { CreateProjectDialog } from "@/web/components/project/CreateProjectDialog";
import { KeyboardShortcutsDialog } from "@/web/components/shell/KeyboardShortcutsDialog";
import { SIDEBAR_PROJECT_LIMIT, SidebarNav } from "@/web/components/shell/workspace/SidebarNav";
import { WorkspaceSwitcher } from "@/web/components/shell/workspace/WorkspaceSwitcher";
import { SyncStatusBadge } from "@/web/components/sync/SyncStatusBadge";
import { ThemeSwitcher } from "@/web/components/theme/ThemeSwitcher";
import { AppShell } from "@/web/components/ui/AppShell";
import { Text } from "@/web/components/ui/Text";
import {
  ThemeControlProvider,
  type ThemeControlValue,
  ThemeOverrideProvider,
} from "@/web/contexts/ThemeControlContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useFavorites } from "@/web/hooks/use-favorites";
import { useChordIndicator, useHotkey, useHotkeyChord } from "@/web/hooks/use-hotkey";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { useThemeApplication } from "@/web/hooks/use-theme";
import { useWorkspaceFreshness } from "@/web/hooks/use-workspace-freshness";
import { workspacesQuery } from "@/web/lib/queries";
import { useWrite } from "@/web/lib/writes/use-write";
import { editWorkspace } from "@/web/lib/writes/workspaces";

export function WorkspaceLayout() {
  const navigate = useNavigate();
  const { workspace, members, projects, projectsStatus, retryProjects, refetchProjects } =
    useWorkspace();
  useWorkspaceFreshness(workspace.id, members.length > 1);
  const { canManageWorkspace } = useWorkspacePermissions();
  const [searchOpen, setSearchOpen] = useState(false);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const storageKey = `cadence:sidebar-projects-expanded:${workspace.id}`;
  const [showAllProjects, setShowAllProjects] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "true";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(showAllProjects));
    } catch {
      // localStorage throws in private browsing and when it is full.
    }
  }, [showAllProjects, storageKey]);
  const activeProjects = useMemo(() => projects.filter((p) => p.status === "active"), [projects]);
  const visibleProjects =
    showAllProjects || activeProjects.length <= SIDEBAR_PROJECT_LIMIT
      ? activeProjects
      : activeProjects.slice(0, SIDEBAR_PROJECT_LIMIT);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useHotkey("k", openSearch, { ctrlOrMeta: true });

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  useHotkey("?", openShortcuts);

  const navToDashboard = useCallback(() => {
    void navigate(`/w/${workspace.slug}/dashboard`);
  }, [navigate, workspace.slug]);
  const navToMyTasks = useCallback(() => {
    void navigate(`/w/${workspace.slug}/my-tasks`);
  }, [navigate, workspace.slug]);
  const navToProjects = useCallback(() => {
    void navigate(`/w/${workspace.slug}/projects`);
  }, [navigate, workspace.slug]);
  const navToSettings = useCallback(() => {
    void navigate(`/w/${workspace.slug}/settings`);
  }, [navigate, workspace.slug]);
  const navToMembers = useCallback(() => {
    void navigate(`/w/${workspace.slug}/settings/members`);
  }, [navigate, workspace.slug]);
  useHotkeyChord("g", "d", navToDashboard);
  useHotkeyChord("g", "m", navToMyTasks);
  useHotkeyChord("g", "p", navToProjects);
  useHotkeyChord("g", "s", navToSettings);
  useHotkeyChord("g", "e", navToMembers);

  const chordPrefix = useChordIndicator();

  const { data: allWorkspacesData } = useQuery({
    ...workspacesQuery(),
  });
  const allWorkspaces = allWorkspacesData?.workspaces ?? [];

  const [projectOverride, setProjectOverride] = useState<ThemeControlValue | null>(null);

  const edit = useWrite(editWorkspace);
  const [themePending, setThemePending] = useState(false);
  const setTheme = useCallback(
    async (theme: Theme | null) => {
      setThemePending(true);
      await edit({ workspaceId: workspace.id, fields: { theme } });
      setThemePending(false);
    },
    [edit, workspace.id]
  );

  const handlePaletteAction = useCallback(
    (action: string) => {
      switch (action) {
        case "create-project":
          setCreateDialogOpen(true);
          break;
        case "toggle-theme":
          if (canManageWorkspace) {
            const nextTheme = (workspace.theme ?? "default") === "default" ? "noir" : "default";
            void setTheme(nextTheme);
          }
          break;
      }
      setSearchOpen(false);
    },
    [canManageWorkspace, workspace.theme, setTheme]
  );

  const workspaceThemeControl = useMemo<ThemeControlValue>(
    () => ({
      scope: "workspace",
      canEdit: canManageWorkspace,
      effectiveTheme: (workspace.theme ?? "default") as Theme,
      setTheme: (theme) => void setTheme(theme),
      hasProjectOverride: false,
      isPending: themePending,
    }),
    [canManageWorkspace, workspace.theme, setTheme, themePending]
  );

  const activeControl = projectOverride ?? workspaceThemeControl;

  useThemeApplication(workspace.theme, projectOverride ? projectOverride.effectiveTheme : null);

  const basePath = `/w/${workspace.slug}`;
  const { favorites, isFavorite, toggleFavorite } = useFavorites(workspace.id);
  const favoriteProjects = useMemo(
    () => projects.filter((p) => favorites.includes(p.id) && p.status === "active"),
    [projects, favorites]
  );

  return (
    <ThemeControlProvider value={activeControl}>
      <ThemeOverrideProvider onOverride={setProjectOverride}>
        <AppShell defaultOpen>
          <AppShell.Navbar>
            <AppShell.Toggle />
            <AppShell.Brand>
              <Text variant="h6">{workspace.name}</Text>
            </AppShell.Brand>
            <AppShell.NavbarActions>
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="command-palette-trigger"
                aria-label="Search workspace"
              >
                <Search size={14} />
                <span className="command-palette-trigger__text">Search...</span>
                <kbd className="command-palette-trigger__kbd">
                  {typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
                    ? "\u2318"
                    : "Ctrl"}
                  K
                </kbd>
              </button>
              {chordPrefix && (
                <span className="chord-indicator">
                  <kbd className="command-palette-trigger__kbd">{chordPrefix}</kbd>
                  <span className="text-fg-muted text-body-3">...</span>
                </span>
              )}
              <SyncStatusBadge />
              <NotificationBell />
              <ThemeSwitcher />
            </AppShell.NavbarActions>
          </AppShell.Navbar>

          <AppShell.Sidebar>
            <WorkspaceSwitcher
              workspace={workspace}
              allWorkspaces={allWorkspaces}
              canManageWorkspace={canManageWorkspace}
              basePath={basePath}
              navigate={navigate}
            />
            <SidebarNav
              basePath={basePath}
              favoriteProjects={favoriteProjects}
              visibleProjects={visibleProjects}
              projectsStatus={projectsStatus}
              retryProjects={retryProjects}
              activeProjects={activeProjects}
              showAllProjects={showAllProjects}
              setShowAllProjects={setShowAllProjects}
              setCreateDialogOpen={setCreateDialogOpen}
              isFavorite={isFavorite}
              toggleFavorite={toggleFavorite}
            />
          </AppShell.Sidebar>

          <AppShell.Main>
            <Outlet />
          </AppShell.Main>

          {searchOpen && (
            <CommandPalette
              open
              onClose={() => setSearchOpen(false)}
              onAction={handlePaletteAction}
            />
          )}
          {shortcutsOpen && (
            <KeyboardShortcutsDialog open onClose={() => setShortcutsOpen(false)} />
          )}
          <CreateProjectDialog
            workspaceId={workspace.id}
            open={createDialogOpen}
            onClose={() => setCreateDialogOpen(false)}
            onCreated={(projectId) => {
              setCreateDialogOpen(false);
              void refetchProjects();
              void navigate(`${basePath}/projects/${projectId}/board`);
            }}
          />
        </AppShell>
      </ThemeOverrideProvider>
    </ThemeControlProvider>
  );
}
