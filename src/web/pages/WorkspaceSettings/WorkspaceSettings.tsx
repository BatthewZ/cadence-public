import { useQueryClient } from "@tanstack/react-query";
import { Palette } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";

import type { Theme } from "@/shared/types/theme";
import { Field, Input, Label, Textarea } from "@/web/components/form";
import { Container, Row, Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { ThemeGrid } from "@/web/components/theme/ThemeGrid";
import { Alert, Button, Card, Dialog, Text } from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { useToast } from "@/web/components/ui/ToastContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { apiErrorMessage } from "@/web/lib/api/client";
import { useWrite } from "@/web/lib/writes/use-write";
import { editWorkspace } from "@/web/lib/writes/workspaces";
import { deleteWorkspace } from "@/web/lib/writes/workspaces-online";

import { MemberPermissionsCard } from "./components/MemberPermissionsCard";
import { SettingsNav } from "./SettingsNav";

export default function WorkspaceSettings() {
  const { workspace } = useWorkspace();
  useDocumentTitle(`${workspace.name} — Settings`);
  const { toast } = useToast();
  const navigate = useNavigate();
  const { canManageWorkspace, canDeleteWorkspace } = useWorkspacePermissions();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const onlineOnly = useOnlineOnly();

  const [prevWorkspaceId, setPrevWorkspaceId] = useState<string | null>(null);
  if (workspace && workspace.id !== prevWorkspaceId) {
    setPrevWorkspaceId(workspace.id);
    setName(workspace.name);
    setSlug(workspace.slug);
    setDescription(workspace.description ?? "");
  }

  const qc = useQueryClient();

  const edit = useWrite(editWorkspace);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [themeSaving, setThemeSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function updateTheme(theme: Theme | null) {
    setThemeSaving(true);
    const { status } = await edit({ workspaceId: workspace.id, fields: { theme } });
    setThemeSaving(false);
    if (status !== "refused") toast("Workspace theme updated.", { variant: "success" });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;

    setSaving(true);
    setSaveError(null);
    const fields = { name: name.trim(), slug, description: description.trim() };
    const { status } = await edit({ workspaceId: workspace.id, fields }, (error) =>
      setSaveError(editWorkspace.refusalMessage(error))
    );
    setSaving(false);
    if (status !== "refused") toast("Workspace settings updated.", { variant: "success" });
  }

  async function handleDelete() {
    if (confirmText !== "DELETE") return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteWorkspace(qc, workspace.id);
      toast("Workspace deleted.", { variant: "success" });
      void navigate("/workspaces");
    } catch (error) {
      setDeleteError(apiErrorMessage(error, "Failed to delete workspace"));
    } finally {
      setDeleting(false);
    }
  }

  function handleDeleteDialogClose() {
    setDeleteDialogOpen(false);
    setConfirmText("");
  }

  const activeTheme = (workspace.theme ?? "default") as Theme;

  return (
    <Container size="lg">
      <Stack gap="r3" className="py-r2">
        <Breadcrumbs>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
            {workspace.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item current>Settings</Breadcrumbs.Item>
        </Breadcrumbs>
        <Text variant="h3">Workspace Settings</Text>
        <SettingsNav basePath={`/w/${workspace.slug}/settings`} />

        <Card>
          <form onSubmit={(e) => void handleSubmit(e)}>
            <Stack gap="r4">
              <Text variant="h5">General</Text>

              {!canManageWorkspace && (
                <Alert variant="info">You do not have permission to edit workspace settings.</Alert>
              )}

              <Field>
                <Label htmlFor="ws-name">Workspace Name</Label>
                <Input
                  id="ws-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="My Workspace"
                  readOnly={!canManageWorkspace}
                  className={!canManageWorkspace ? "bg-surface-2 cursor-not-allowed" : ""}
                />
              </Field>

              <Field>
                <Label htmlFor="ws-slug">URL</Label>
                <Input
                  id="ws-slug"
                  type="text"
                  value={slug}
                  readOnly
                  className="bg-surface-2 cursor-not-allowed"
                />
                <Text variant="body-3" color="muted">
                  The workspace URL cannot be changed after creation.
                </Text>
              </Field>

              <Field>
                <Label htmlFor="ws-description">Description</Label>
                <Textarea
                  id="ws-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What is this workspace for?"
                  readOnly={!canManageWorkspace}
                  className={!canManageWorkspace ? "bg-surface-2 cursor-not-allowed" : ""}
                />
              </Field>

              {saveError && <Alert variant="error">{saveError}</Alert>}

              {canManageWorkspace && (
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={saving || onlineOnly.disabled}
                  title={onlineOnly.title}
                >
                  {saving ? "Saving..." : "Save Changes"}
                </Button>
              )}
            </Stack>
          </form>
        </Card>

        {canManageWorkspace && (
          <Card>
            <Stack gap="r4">
              <Row gap="r5" align="center">
                <Palette size={18} className="text-accent" />
                <Text variant="h5">Workspace Theme</Text>
              </Row>
              <Text variant="body-2" color="secondary">
                Choose a theme for all workspace members. This theme applies across the workspace
                unless a project specifies its own override.
              </Text>
              <ThemeGrid
                activeTheme={activeTheme}
                onSelect={(t) => void updateTheme(t === "default" ? null : t)}
                disabled={themeSaving}
              />
            </Stack>
          </Card>
        )}

        {canManageWorkspace && <MemberPermissionsCard workspace={workspace} />}

        {canDeleteWorkspace && (
          <Card className="border border-status-error/30">
            <Stack gap="r4">
              <Text variant="h5" className="text-status-error">
                Danger Zone
              </Text>
              <Text variant="body-2" color="secondary">
                This will permanently delete the workspace and all its data. This action cannot be
                undone.
              </Text>
              <div>
                <Button
                  variant="danger"
                  size="md"
                  onClick={() => setDeleteDialogOpen(true)}
                  disabled={onlineOnly.disabled}
                  title={onlineOnly.title}
                >
                  Delete Workspace
                </Button>
              </div>
            </Stack>
          </Card>
        )}
      </Stack>

      {canDeleteWorkspace && (
        <Dialog open={deleteDialogOpen} onClose={handleDeleteDialogClose}>
          <Stack gap="r4">
            <Text variant="h5" weight="semibold">
              Delete Workspace
            </Text>
            <Text variant="body-2" color="secondary">
              This will permanently delete the workspace and all associated projects, tasks, and
              members. Type <strong>DELETE</strong> to confirm.
            </Text>

            <Field>
              <Label htmlFor="confirmDeleteWorkspace">Confirmation</Label>
              <Input
                id="confirmDeleteWorkspace"
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Type DELETE to confirm"
              />
            </Field>

            {deleteError && <Alert variant="error">{deleteError}</Alert>}

            <Row gap="r4" justify="end" className="pt-r3">
              <Button variant="ghost" size="md" onClick={handleDeleteDialogClose}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="md"
                onClick={() => void handleDelete()}
                disabled={confirmText !== "DELETE" || deleting || onlineOnly.disabled}
                title={onlineOnly.title}
              >
                {deleting ? "Deleting..." : "Delete Workspace"}
              </Button>
            </Row>
          </Stack>
        </Dialog>
      )}
    </Container>
  );
}
