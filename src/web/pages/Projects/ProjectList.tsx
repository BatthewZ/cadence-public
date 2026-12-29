import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import type { ProjectStatus } from "@/shared/types/roles";
import { Row, Stack } from "@/web/components/layout";
import { CreateProjectDialog } from "@/web/components/project/CreateProjectDialog";
import { NewProjectButton } from "@/web/components/project/NewProjectButton";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import {
  Card,
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateTitle,
  Skeleton,
  Tabs,
  Text,
} from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import { useToast } from "@/web/components/ui/ToastContext";
import { useWorkspace, type WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useFavorites } from "@/web/hooks/use-favorites";
import {
  NO_PROJECTS_FOR_MEMBER_DESCRIPTION,
  useWorkspacePermissions,
} from "@/web/hooks/use-permissions";
import { apiErrorMessage } from "@/web/lib/api/client";
import { editProject } from "@/web/lib/writes/projects";
import { deleteProject } from "@/web/lib/writes/projects-online";
import { useWrite } from "@/web/lib/writes/use-write";

import { DuplicateProjectDialog } from "./components/DuplicateProjectDialog";
import { ProjectCardGrid } from "./components/ProjectCardGrid";
import { RenameProjectDialog } from "./components/RenameProjectDialog";

function ProjectListSkeleton() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: 3 }, (_, i) => (
        <Card key={i}>
          <Stack gap="r5">
            <Skeleton variant="text" className="h-5 w-3/4" />
            <Skeleton variant="text" className="h-4 w-full" />
            <Skeleton variant="text" className="h-4 w-1/2" />
            <Skeleton variant="rectangular" className="h-6 w-16 rounded" />
            <Row gap="r4">
              <Skeleton variant="text" className="h-3 w-20" />
              <Skeleton variant="text" className="h-3 w-16" />
            </Row>
          </Stack>
        </Card>
      ))}
    </div>
  );
}

export default function ProjectList() {
  const navigate = useNavigate();
  const { workspace, projects, projectsStatus, retryProjects, refetchProjects } = useWorkspace();
  useDocumentTitle(`${workspace.name} — Projects`);
  const { canCreateProject } = useWorkspacePermissions();

  const { toast } = useToast();
  const qc = useQueryClient();
  const edit = useWrite(editProject);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceProject | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [renameTarget, setRenameTarget] = useState<WorkspaceProject | null>(null);
  const [duplicateTarget, setDuplicateTarget] = useState<WorkspaceProject | null>(null);
  const { isFavorite, toggleFavorite } = useFavorites(workspace?.id ?? "");
  const [activeTab, setActiveTab] = useState<string>("active");

  function handleOpenProject(projectId: string) {
    if (!workspace) return;
    void navigate(`/w/${workspace.slug}/projects/${projectId}/board`);
  }

  async function handleChangeProjectStatus(
    project: WorkspaceProject,
    status: ProjectStatus,
    successMessage: string,
    failureMessage: string
  ) {
    const outcome = await edit({ project, fields: { status } }, (error) =>
      toast(apiErrorMessage(error, failureMessage), { variant: "error" })
    );
    if (outcome.status !== "refused") toast(successMessage, { variant: "success" });
  }

  async function handleDeleteProject() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteProject(qc, deleteTarget);
      toast("Project deleted", { variant: "success" });
      setDeleteTarget(null);
    } catch {
      toast("Failed to delete project", { variant: "error" });
    } finally {
      setDeleting(false);
    }
  }

  const activeProjects = useMemo(() => projects.filter((p) => p.status === "active"), [projects]);
  const completedProjects = useMemo(
    () => projects.filter((p) => p.status === "completed"),
    [projects]
  );
  const archivedProjects = useMemo(
    () => projects.filter((p) => p.status === "archived"),
    [projects]
  );

  const gridProps = {
    onOpenProject: handleOpenProject,
    onOpenRenameDialog: setRenameTarget,
    onNavigateToSettings: (projectId: string) => {
      if (!workspace) return;
      void navigate(`/w/${workspace.slug}/projects/${projectId}/settings`);
    },
    onChangeProjectStatus: handleChangeProjectStatus,
    onDeleteProject: setDeleteTarget,
    onDuplicateProject: setDuplicateTarget,
    isFavorite,
    toggleFavorite,
  };

  return (
    <Stack gap="r4">
      <Breadcrumbs>
        <Breadcrumbs.Item href={`/w/${workspace?.slug}/dashboard`}>
          {workspace?.name}
        </Breadcrumbs.Item>
        <Breadcrumbs.Item current>Projects</Breadcrumbs.Item>
      </Breadcrumbs>
      <Row justify="between">
        <Text variant="h3">Projects</Text>
        <NewProjectButton
          onClick={() => setDialogOpen(true)}
          disabled={projectsStatus === "loading"}
        />
      </Row>

      <ListNotice what="Projects" status={projectsStatus} retry={retryProjects} />

      {projectsStatus === "loading" && <ProjectListSkeleton />}

      {projectsStatus !== "ready" ? null : projects.length === 0 ? (
        <EmptyState>
          <EmptyStateTitle>No projects yet</EmptyStateTitle>
          <EmptyStateDescription>
            {canCreateProject
              ? "Create your first project to start tracking tasks"
              : NO_PROJECTS_FOR_MEMBER_DESCRIPTION}
          </EmptyStateDescription>
          {canCreateProject && (
            <EmptyStateActions>
              <NewProjectButton onClick={() => setDialogOpen(true)} label="Create Project" />
            </EmptyStateActions>
          )}
        </EmptyState>
      ) : (
        <Tabs defaultValue="active" value={activeTab} onValueChange={setActiveTab}>
          <Tabs.List>
            <Tabs.Tab value="active">Active ({activeProjects.length})</Tabs.Tab>
            <Tabs.Tab value="completed">Completed ({completedProjects.length})</Tabs.Tab>
            <Tabs.Tab value="archived">Archived ({archivedProjects.length})</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="active">
            {activeProjects.length === 0 ? (
              <EmptyState>
                <EmptyStateTitle>No active projects</EmptyStateTitle>
                <EmptyStateDescription>
                  {canCreateProject
                    ? "Create a new project to get started"
                    : "Nothing active right now. A workspace admin can create a project or add you to one."}
                </EmptyStateDescription>
                {canCreateProject && (
                  <EmptyStateActions>
                    <NewProjectButton onClick={() => setDialogOpen(true)} label="Create Project" />
                  </EmptyStateActions>
                )}
              </EmptyState>
            ) : (
              <ProjectCardGrid projects={activeProjects} tab="active" {...gridProps} />
            )}
          </Tabs.Panel>
          <Tabs.Panel value="completed">
            {completedProjects.length === 0 ? (
              <EmptyState>
                <EmptyStateTitle>No completed projects yet</EmptyStateTitle>
                <EmptyStateDescription>
                  Projects you mark as completed will appear here
                </EmptyStateDescription>
              </EmptyState>
            ) : (
              <ProjectCardGrid projects={completedProjects} tab="completed" {...gridProps} />
            )}
          </Tabs.Panel>
          <Tabs.Panel value="archived">
            {archivedProjects.length === 0 ? (
              <EmptyState>
                <EmptyStateTitle>No archived projects</EmptyStateTitle>
                <EmptyStateDescription>Projects you archive will appear here</EmptyStateDescription>
              </EmptyState>
            ) : (
              <ProjectCardGrid projects={archivedProjects} tab="archived" {...gridProps} />
            )}
          </Tabs.Panel>
        </Tabs>
      )}

      {workspace && (
        <CreateProjectDialog
          workspaceId={workspace.id}
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          onCreated={(projectId) => {
            void refetchProjects();
            setDialogOpen(false);
            void navigate(`/w/${workspace.slug}/projects/${projectId}/board`);
          }}
        />
      )}

      <DuplicateProjectDialog
        duplicateTarget={duplicateTarget}
        onClose={() => setDuplicateTarget(null)}
        onDuplicated={(projectId) => {
          setDuplicateTarget(null);
          void refetchProjects();
          void navigate(`/w/${workspace.slug}/projects/${projectId}/board`);
        }}
      />

      <RenameProjectDialog renameTarget={renameTarget} onClose={() => setRenameTarget(null)} />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleDeleteProject()}
        title="Delete Project"
        confirmLabel="Delete Project"
        confirmingLabel="Deleting..."
        confirming={deleting}
      >
        Are you sure you want to delete <strong>{deleteTarget?.name}</strong>? This will permanently
        delete all tasks and data. This action cannot be undone.
      </ConfirmDialog>
    </Stack>
  );
}
