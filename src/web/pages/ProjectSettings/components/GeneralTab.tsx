import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, FolderKanban, ImagePlus, X } from "lucide-react";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import type { useNavigate } from "react-router-dom";

import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "@/shared/schemas/upload";
import type { ProjectStatus } from "@/shared/types/roles";
import { Checkbox, Field, Input, Label, Select, Textarea } from "@/web/components/form";
import { Row, Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Alert, Button, Card, Dialog, Text, Tooltip } from "@/web/components/ui";
import { IconDisplay } from "@/web/components/ui/IconDisplay";
import { IconPicker } from "@/web/components/ui/IconPicker";
import type { useToast } from "@/web/components/ui/ToastContext";
import type { useProject } from "@/web/contexts/ProjectContext";
import { useProjectCover } from "@/web/hooks/use-project-cover";
import { apiErrorMessage } from "@/web/lib/api/client";
import { downloadWhenEditsAreSaved } from "@/web/lib/api/client-saved-edits";
import { editProject } from "@/web/lib/writes/projects";
import { deleteProject } from "@/web/lib/writes/projects-online";
import { useWrite } from "@/web/lib/writes/use-write";
import { formatBytes } from "@/web/util/format";

type Project = ReturnType<typeof useProject>["project"];

const savedForm = (project: Project) => ({
  name: project.name,
  description: project.description ?? "",
  status: project.status,
  budget: project.budget != null ? String(project.budget / 100) : "",
  autoAssignCreator: project.autoAssignCreator ?? false,
});

export function GeneralTab({
  project,
  toast,
  navigate,
}: {
  project: Project;
  toast: ReturnType<typeof useToast>["toast"];
  navigate: ReturnType<typeof useNavigate>;
}) {
  const { id: projectId } = project;
  const icon = project.icon ?? null;
  const [typed, setTyped] = useState<Partial<ReturnType<typeof savedForm>>>({});
  const { name, description, status, budget, autoAssignCreator } = {
    ...savedForm(project),
    ...typed,
  };
  const type = (fields: typeof typed) => setTyped((current) => ({ ...current, ...fields }));
  const [iconDialogOpen, setIconDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [coverValidationError, setCoverValidationError] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const { coverUrl, coverUploading, handleCoverUpload, handleCoverRemove } =
    useProjectCover(project);

  const qc = useQueryClient();
  const onlineOnly = useOnlineOnly();
  const csvExport = useMutation({
    mutationFn: () => downloadWhenEditsAreSaved(`/api/projects/${projectId}/export/csv`),
    onError: (error) =>
      toast(apiErrorMessage(error, "Failed to export tasks"), { variant: "error" }),
  });

  const edit = useWrite(editProject);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [typedFor, setTypedFor] = useState(projectId);
  if (typedFor !== projectId) {
    setTypedFor(projectId);
    setTyped({});
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;

    const budgetCents = budget.trim() === "" ? null : Math.round(parseFloat(budget) * 100);
    if (budgetCents !== null && (isNaN(budgetCents) || budgetCents < 0)) return;

    setSaving(true);
    setSaveError(null);
    const { status: outcome } = await edit(
      {
        project,
        fields: {
          name: name.trim(),
          description: description.trim(),
          status,
          budget: budgetCents,
          autoAssignCreator,
        },
      },
      (error) => setSaveError(editProject.refusalMessage(error))
    );
    setSaving(false);
    if (outcome === "refused") return;
    setTyped((current) => (current === typed ? {} : current));
    toast("Project settings updated.", { variant: "success" });
  }

  const handleIconChange = (newIcon: string | null) => {
    setIconDialogOpen(false);
    void edit({ project, fields: { icon: newIcon } });
  };

  function handleCoverFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setCoverValidationError(
        `File type "${file.type || "unknown"}" is not allowed. Accepted: ${ALLOWED_IMAGE_TYPES.join(", ")}.`
      );
      return;
    }
    if (file.size > MAX_UPLOAD_SIZE) {
      setCoverValidationError(
        `File is too large (${formatBytes(file.size)}). Maximum size is ${formatBytes(MAX_UPLOAD_SIZE)}.`
      );
      return;
    }

    setCoverValidationError(null);
    void handleCoverUpload(file);
  }

  async function handleDelete() {
    if (confirmText !== "DELETE") return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteProject(qc, project);
      toast("Project deleted.", { variant: "success" });
      void navigate("/workspaces");
    } catch (error) {
      setDeleteError(apiErrorMessage(error, "Failed to delete project"));
    } finally {
      setDeleting(false);
    }
  }

  const coverAcceptString = ALLOWED_IMAGE_TYPES.join(",");

  return (
    <>
      <Card>
        <form onSubmit={(e) => void handleSubmit(e)}>
          <Stack gap="r4">
            <Field>
              <Label htmlFor="proj-name">Project Name</Label>
              <Row gap="r5" align="center">
                <Tooltip content={icon ? `Icon: ${icon}` : "Choose an icon"}>
                  <button
                    type="button"
                    onClick={() => setIconDialogOpen(true)}
                    className="shrink-0 inline-flex items-center justify-center py-r5 px-r5 rounded-md border border-dashed border-border-default bg-surface-0 hover:bg-surface-2 active:bg-surface-3 active:scale-95 duration-fast cursor-pointer ring-2 ring-transparent focus-visible:ring-border-focus focus-visible:ring-offset-2 data-has-icon:border-solid data-has-icon:border-border-strong"
                    aria-label={icon ? `Change icon (${icon})` : "Choose icon"}
                    data-has-icon={icon ? "" : undefined}
                  >
                    {icon ? (
                      <IconDisplay name={icon} size={24} />
                    ) : (
                      <FolderKanban size={24} className="text-fg-muted" />
                    )}
                  </button>
                </Tooltip>
                <Input
                  id="proj-name"
                  type="text"
                  value={name}
                  onChange={(e) => type({ name: e.target.value })}
                  placeholder="My Project"
                  className="flex-1"
                />
              </Row>
            </Field>

            <Field>
              <Label htmlFor="proj-desc">Description</Label>
              <Textarea
                id="proj-desc"
                value={description}
                onChange={(e) => type({ description: e.target.value })}
                placeholder="What is this project about?"
              />
            </Field>

            <Field>
              <Label htmlFor="proj-status">Status</Label>
              <Select
                id="proj-status"
                value={status}
                onChange={(e) => type({ status: e.target.value as ProjectStatus })}
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="completed">Completed</option>
              </Select>
            </Field>

            <Field>
              <Label htmlFor="proj-budget">Budget</Label>
              <Row gap="r5" align="center">
                <Text variant="body-2" color="muted">
                  $
                </Text>
                <Input
                  id="proj-budget"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budget}
                  onChange={(e) => type({ budget: e.target.value })}
                  placeholder="0.00"
                  className="flex-1"
                />
              </Row>
              <Text variant="body-3" color="muted">
                Set a budget to track spending against task costs. Leave empty for no budget.
              </Text>
            </Field>

            <Field>
              <Row gap="r4" align="center">
                <Checkbox
                  id="proj-auto-assign"
                  checked={autoAssignCreator}
                  onChange={(e) => type({ autoAssignCreator: e.target.checked })}
                />
                <Label htmlFor="proj-auto-assign" className="mb-0 cursor-pointer">
                  Auto-assign tasks to creator
                </Label>
              </Row>
              <Text variant="body-3" color="muted">
                When enabled, new tasks are automatically assigned to whoever creates them.
              </Text>
            </Field>

            <Field>
              <Label>Cover Image</Label>
              <input
                ref={coverInputRef}
                type="file"
                accept={coverAcceptString}
                onChange={handleCoverFileChange}
                className="hidden"
                aria-hidden="true"
                tabIndex={-1}
              />
              <Row gap="r5" align="center">
                {coverUrl ? (
                  <>
                    <div className="h-12 w-24 rounded-md overflow-hidden bg-surface-1 shrink-0">
                      <img
                        src={coverUrl}
                        alt="Cover preview"
                        className="h-full w-full object-cover"
                        style={{ objectPosition: `center ${project.coverImagePosition ?? 50}%` }}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => coverInputRef.current?.click()}
                      disabled={coverUploading || onlineOnly.disabled}
                      title={onlineOnly.title}
                    >
                      {coverUploading ? "Uploading..." : "Change"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleCoverRemove()}
                      disabled={onlineOnly.disabled}
                      title={onlineOnly.title}
                    >
                      Remove
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => coverInputRef.current?.click()}
                    disabled={coverUploading || onlineOnly.disabled}
                    title={onlineOnly.title}
                  >
                    <ImagePlus size={16} className="mr-1" />
                    {coverUploading ? "Uploading..." : "Add cover image"}
                  </Button>
                )}
              </Row>
              {coverValidationError && (
                <Text variant="body-3" className="text-status-error">
                  {coverValidationError}
                </Text>
              )}
            </Field>

            {saveError && <Alert variant="error">{saveError}</Alert>}

            <Button type="submit" variant="primary" size="md" disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </Button>
          </Stack>
        </form>
      </Card>

      <Card>
        <Stack gap="r4">
          <Text variant="h5">Export</Text>
          <Text variant="body-2" color="secondary">
            Download every task in this project as a CSV spreadsheet, including group, assignee, due
            date, priority, labels, completion state, and cost.
          </Text>
          <div>
            <Button
              variant="secondary"
              size="md"
              disabled={onlineOnly.disabled}
              title={onlineOnly.title}
              aria-busy={csvExport.isPending || undefined}
              onClick={() => !csvExport.isPending && csvExport.mutate()}
            >
              <Download size={16} className="mr-1" />
              Export tasks (CSV)
            </Button>
          </div>
        </Stack>
      </Card>

      <Card className="border border-status-error/30">
        <Stack gap="r4">
          <Text variant="h5" className="text-status-error">
            Danger Zone
          </Text>
          <Text variant="body-2" color="secondary">
            Permanently delete this project and all its tasks. This action cannot be undone.
          </Text>
          <div>
            <Button
              variant="danger"
              size="md"
              onClick={() => setDeleteDialogOpen(true)}
              disabled={onlineOnly.disabled}
              title={onlineOnly.title}
            >
              Delete Project
            </Button>
          </div>
        </Stack>
      </Card>

      <Dialog
        open={deleteDialogOpen}
        onClose={() => {
          setDeleteDialogOpen(false);
          setConfirmText("");
        }}
      >
        <Stack gap="r4" className="p-r2">
          <Text variant="h5" weight="semibold">
            Delete Project
          </Text>
          <Text variant="body-2" color="secondary">
            This will permanently delete the project and all associated tasks. Type{" "}
            <strong>DELETE</strong> to confirm.
          </Text>

          <Field>
            <Label htmlFor="confirmDeleteProject">Confirmation</Label>
            <Input
              id="confirmDeleteProject"
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
            />
          </Field>

          {deleteError && <Alert variant="error">{deleteError}</Alert>}

          <Row gap="r4" justify="end" className="pt-r3">
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setDeleteDialogOpen(false);
                setConfirmText("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => void handleDelete()}
              disabled={confirmText !== "DELETE" || deleting || onlineOnly.disabled}
              title={onlineOnly.title}
            >
              {deleting ? "Deleting..." : "Delete Project"}
            </Button>
          </Row>
        </Stack>
      </Dialog>

      <Dialog open={iconDialogOpen} onClose={() => setIconDialogOpen(false)}>
        <Stack gap="r4">
          <Row justify="between" align="center">
            <Text variant="h5">Choose Icon</Text>
            <button
              type="button"
              onClick={() => setIconDialogOpen(false)}
              className="inline-flex items-center justify-center rounded-md p-r5 text-fg-secondary hover:bg-surface-2 active:bg-surface-3 duration-fast cursor-pointer"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </Row>
          <Text variant="body-2" color="secondary">
            Select an icon to represent this project in navigation and breadcrumbs.
          </Text>
          <IconPicker value={icon} onChange={handleIconChange} portal={false} />
          {icon && (
            <Button type="button" variant="ghost" size="sm" onClick={() => handleIconChange(null)}>
              Clear icon
            </Button>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
