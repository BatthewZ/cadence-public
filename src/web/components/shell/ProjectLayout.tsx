import {
  BarChart3,
  CalendarDays,
  CalendarRange,
  Download,
  FolderKanban,
  LayoutGrid,
  List,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router-dom";

import { type Theme, THEMES } from "@/shared/types/theme";
import { CoverImage } from "@/web/components/cover/CoverImage";
import { Input } from "@/web/components/form/Input";
import { Row, Stack } from "@/web/components/layout";
import { ImportIcsDialog } from "@/web/components/project/ImportIcsDialog";
import { TaskFilterBar } from "@/web/components/project/TaskFilterBar";
import { RoleNotice } from "@/web/components/shell/RoleNotice";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { TaskDetailPanel } from "@/web/components/task/detail/TaskDetailPanel";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { Button } from "@/web/components/ui/Button";
import { Dialog } from "@/web/components/ui/Dialog";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import { IconButton } from "@/web/components/ui/IconButton";
import { IconDisplay } from "@/web/components/ui/IconDisplay";
import { IconPicker } from "@/web/components/ui/IconPicker";
import { Tabs } from "@/web/components/ui/Tabs";
import { Text } from "@/web/components/ui/Text";
import { useToast } from "@/web/components/ui/ToastContext";
import { ProjectProvider, useProject } from "@/web/contexts/ProjectContext";
import { type ThemeControlValue, useSetThemeOverride } from "@/web/contexts/ThemeControlContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useProjectPermissions } from "@/web/hooks/use-permissions";
import { useProjectCover } from "@/web/hooks/use-project-cover";
import { useRecents } from "@/web/hooks/use-recents";
import { downloadProjectICS } from "@/web/lib/export-ics";
import { editProject } from "@/web/lib/writes/projects";
import { useWrite } from "@/web/lib/writes/use-write";

function ProjectLayoutInner() {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const { workspace } = useWorkspace();
  const { addRecent } = useRecents(workspace.id);
  const { project, tasks } = useProject();
  const { isProjectAdmin, canEditTasks, isResolved, rosterStatus, retryRoster } =
    useProjectPermissions(project.id);
  const edit = useWrite(editProject);
  const [themePending, setThemePending] = useState(false);
  const onlineOnly = useOnlineOnly();
  const {
    coverUrl,
    coverSrcSet,
    coverAttribution,
    coverUploading,
    handleCoverUpload,
    handleCoverRemove,
    handleCoverApplyUnsplash,
  } = useProjectCover(project);

  const raw = project.theme ?? workspace.theme ?? "default";
  const effectiveTheme: Theme = THEMES.includes(raw as Theme) ? (raw as Theme) : "default";

  const setTheme = useCallback(
    async (theme: Theme | null) => {
      setThemePending(true);
      await edit({ project, fields: { theme } });
      setThemePending(false);
    },
    [edit, project]
  );

  const projectThemeControl = useMemo<ThemeControlValue>(
    () => ({
      scope: "project",
      canEdit: isProjectAdmin,
      effectiveTheme,
      setTheme: (theme) => void setTheme(theme),
      hasProjectOverride: project.theme != null,
      isPending: themePending,
    }),
    [isProjectAdmin, effectiveTheme, setTheme, project.theme, themePending]
  );

  const setThemeOverride = useSetThemeOverride();
  useEffect(() => {
    if (setThemeOverride) {
      setThemeOverride(projectThemeControl);
    }
    return () => {
      if (setThemeOverride) {
        setThemeOverride(null);
      }
    };
  }, [setThemeOverride, projectThemeControl]);

  useEffect(() => {
    addRecent({ id: project.id, name: project.name, type: "project" });
  }, [project.id, project.name, addRecent]);

  const handleCoverPositionChange = useCallback(
    (coverImagePosition: number) => void edit({ project, fields: { coverImagePosition } }),
    [edit, project]
  );

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState("");
  const titleDirty = useRef(false);

  const handleTitleSave = () => {
    if (!titleDirty.current) return;
    setEditingTitle(false);
    titleDirty.current = false;
    const name = titleValue.trim();
    if (name && name !== project.name) void edit({ project, fields: { name } });
  };

  const [iconPickerOpen, setIconPickerOpen] = useState(false);

  const handleIconChange = (icon: string | null) => {
    setIconPickerOpen(false);
    void edit({ project, fields: { icon } });
  };

  const [importIcsOpen, setImportIcsOpen] = useState(false);

  const handleExportCalendar = useCallback(() => {
    const exported = downloadProjectICS(project.name, tasks);
    if (exported === 0) {
      toast("This project has no tasks with dates to export.", { variant: "info" });
    }
  }, [project.name, tasks, toast]);

  const basePath = `/w/${workspace.slug}/projects/${project.id}`;

  const segments = location.pathname.split("/");
  const lastSegment = segments[segments.length - 1];
  const activeTab = ["dashboard", "board", "list", "timeline", "calendar", "settings"].includes(
    lastSegment
  )
    ? lastSegment
    : "board";

  const showCalendarMenu = activeTab !== "settings" && activeTab !== "dashboard";

  function handleTabChange(value: string) {
    void navigate(`${basePath}/${value}`);
  }

  return (
    <Stack gap="r3" className="py-r2">
      <Breadcrumbs>
        <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
          {workspace.name}
        </Breadcrumbs.Item>
        <Breadcrumbs.Item href={`/w/${workspace.slug}/projects`}>Projects</Breadcrumbs.Item>
        <Breadcrumbs.Item href={basePath}>{project.name}</Breadcrumbs.Item>
        <Breadcrumbs.Item current>
          {activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
        </Breadcrumbs.Item>
      </Breadcrumbs>
      <CoverImage
        coverUrl={coverUrl}
        coverSrcSet={coverSrcSet}
        coverAttribution={coverAttribution}
        onUpload={(file) => void handleCoverUpload(file)}
        onApplyUnsplash={(photo) => void handleCoverApplyUnsplash(photo)}
        onRemove={() => void handleCoverRemove()}
        uploading={coverUploading}
        editable={isProjectAdmin && onlineOnly.online}
        position={project.coverImagePosition}
        onPositionChange={handleCoverPositionChange}
      />

      <div>
        <div className="flex items-center gap-3">
          {isProjectAdmin ? (
            <>
              <button
                type="button"
                onClick={() => setIconPickerOpen(true)}
                className="shrink-0 inline-flex items-center justify-center size-8 rounded hover:bg-surface-2 active:bg-surface-3 duration-fast cursor-pointer text-fg-secondary"
                aria-label={project.icon ? `Project icon: ${project.icon}` : "Choose project icon"}
              >
                <IconDisplay name={project.icon} fallback={FolderKanban} size={28} />
              </button>
              <Dialog open={iconPickerOpen} onClose={() => setIconPickerOpen(false)}>
                <Stack gap="r4">
                  <Row justify="between" align="center">
                    <Text variant="h5">Choose Icon</Text>
                    <button
                      type="button"
                      onClick={() => setIconPickerOpen(false)}
                      className="inline-flex items-center justify-center rounded-md p-r5 text-fg-secondary hover:bg-surface-2 active:bg-surface-3 duration-fast cursor-pointer"
                      aria-label="Close"
                    >
                      <X size={20} />
                    </button>
                  </Row>
                  <Text variant="body-2" color="secondary">
                    Select an icon to represent this project in navigation and breadcrumbs.
                  </Text>
                  <IconPicker
                    value={project.icon ?? null}
                    onChange={handleIconChange}
                    portal={false}
                  />
                  {project.icon && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleIconChange(null)}
                    >
                      Clear icon
                    </Button>
                  )}
                </Stack>
              </Dialog>
            </>
          ) : (
            <IconDisplay name={project.icon} fallback={FolderKanban} size={28} />
          )}
          {!editingTitle ? (
            <Text
              variant="h3"
              weight="bold"
              className={isProjectAdmin ? "cursor-pointer hover:text-accent duration-fast" : ""}
              onClick={
                isProjectAdmin
                  ? () => {
                      setTitleValue(project.name);
                      setEditingTitle(true);
                    }
                  : undefined
              }
              title={isProjectAdmin ? "Click to edit" : undefined}
            >
              {project.name}
            </Text>
          ) : (
            <Input
              autoFocus
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onFocus={() => {
                titleDirty.current = true;
              }}
              onBlur={handleTitleSave}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleTitleSave();
                if (e.key === "Escape") {
                  setEditingTitle(false);
                  titleDirty.current = false;
                }
              }}
              className="text-h3 font-bold bg-transparent px-r6 py-0 rounded border-none"
            />
          )}
        </div>
        {project.description && (
          <Text variant="body-2" color="muted" className="mt-0.5 ml-[2.5rem]">
            {project.description}
          </Text>
        )}
      </div>

      <div className="flex items-center justify-between gap-4 min-w-0">
        <Tabs
          value={activeTab}
          onValueChange={handleTabChange}
          defaultValue="board"
          className="min-w-0"
        >
          <Tabs.List>
            <Tabs.Tab value="dashboard">
              <span className="inline-flex items-center gap-r6">
                <BarChart3 size={14} />
                Dashboard
              </span>
            </Tabs.Tab>
            <Tabs.Tab value="board">
              <span className="inline-flex items-center gap-r6">
                <LayoutGrid size={14} />
                Board
              </span>
            </Tabs.Tab>
            <Tabs.Tab value="list">
              <span className="inline-flex items-center gap-r6">
                <List size={14} />
                List
              </span>
            </Tabs.Tab>
            <Tabs.Tab value="timeline">
              <span className="inline-flex items-center gap-r6">
                <CalendarRange size={14} />
                Timeline
              </span>
            </Tabs.Tab>
            <Tabs.Tab value="calendar">
              <span className="inline-flex items-center gap-r6">
                <CalendarDays size={14} />
                Calendar
              </span>
            </Tabs.Tab>
            {isProjectAdmin && (
              <Tabs.Tab value="settings">
                <span className="inline-flex items-center gap-r6">
                  <Settings size={14} />
                  Settings
                </span>
              </Tabs.Tab>
            )}
          </Tabs.List>
        </Tabs>
        {showCalendarMenu && (
          <DropdownMenu placement="bottom-end">
            <DropdownMenu.Trigger asChild>
              <IconButton aria-label="Calendar export and import">
                <Download size={16} />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              <DropdownMenu.Item
                index={0}
                icon={<Download size={14} />}
                onSelect={handleExportCalendar}
              >
                Export calendar (.ics)
              </DropdownMenu.Item>
              {canEditTasks && (
                <DropdownMenu.Item
                  index={1}
                  icon={<Upload size={14} />}
                  onSelect={() => setImportIcsOpen(true)}
                  disabled={onlineOnly.disabled}
                  title={onlineOnly.title}
                >
                  Import calendar (.ics)…
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
      </div>

      {activeTab !== "settings" && activeTab !== "dashboard" && <TaskFilterBar tasks={tasks} />}

      {activeTab !== "settings" && (
        <RoleNotice isResolved={isResolved} rosterStatus={rosterStatus} retryRoster={retryRoster} />
      )}

      <Outlet />

      <TaskDetailPanel />

      {canEditTasks && (
        <ImportIcsDialog open={importIcsOpen} onClose={() => setImportIcsOpen(false)} />
      )}
    </Stack>
  );
}

export function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>();

  if (!projectId) {
    return null;
  }

  return (
    <ProjectProvider projectId={projectId}>
      <ProjectLayoutInner />
    </ProjectProvider>
  );
}
