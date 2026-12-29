import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useState } from "react";

import { MAX_IMPORT_FILE_BYTES } from "@/shared/schemas/workspace-export";
import {
  type ImportCounts,
  type ImportPreview,
  type ImportResponse,
  type ImportResult,
  type ImportSkipped,
} from "@/shared/schemas/workspace-import";
import { Checkbox, Label } from "@/web/components/form";
import { Container, Row, Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Alert, Badge, Button, Card, Text } from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { FileUpload } from "@/web/components/ui/FileUpload";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { api, ApiError, apiErrorMessage } from "@/web/lib/api/client";
import { downloadWhenEditsAreSaved } from "@/web/lib/api/client-saved-edits";
import { queryKeys } from "@/web/lib/query-keys";
import { formatBytes } from "@/web/util/format";
import { cn } from "@/web/util/style/style";

import { AdminOnlyNotice } from "./components/AdminOnlyNotice";
import { SettingsNav } from "./SettingsNav";

const COUNT_ROWS: ReadonlyArray<readonly [keyof ImportCounts, string]> = [
  ["projects", "Projects"],
  ["taskGroups", "Task groups"],
  ["tasks", "Tasks"],
  ["labels", "Labels"],
  ["subtasks", "Subtasks"],
  ["comments", "Comments"],
];

const SKIPPED_ROWS: ReadonlyArray<readonly [keyof ImportSkipped, string]> = [
  ["webhooks", "Webhooks"],
  ["teams", "Teams"],
  ["invitations", "Invitations"],
  ["attachments", "Attachments"],
  ["activity", "Activity history"],
  ["closedItems", "Archived (closed) items"],
];

const SOURCE_FORMAT_LABELS = { cadence: "Cadence", trello: "Trello" } as const;

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function importErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 413) {
      return `That file is too large to import — the limit is ${formatBytes(MAX_IMPORT_FILE_BYTES)}.`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Import failed. Please try again.";
}

function BorderedList({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: "default" | "error";
}) {
  return (
    <ul
      className={cn(
        "rounded-md border divide-y divide-border-default/40",
        tone === "error" ? "border-status-error/30" : "border-border-default"
      )}
    >
      {children}
    </ul>
  );
}

function KeyValueRow({ label, value }: { label: string; value: number }) {
  return (
    <li className="flex items-center justify-between gap-r4 px-r4 py-r5">
      <Text variant="body-2">{label}</Text>
      <Text variant="body-2" weight="semibold">
        {value}
      </Text>
    </li>
  );
}

function CountsTable({ counts }: { counts: ImportCounts }) {
  return (
    <BorderedList>
      {COUNT_ROWS.map(([key, label]) => (
        <KeyValueRow key={key} label={label} value={counts[key]} />
      ))}
    </BorderedList>
  );
}

function SkippedSummary({ skipped }: { skipped: ImportSkipped }) {
  const rows = SKIPPED_ROWS.filter(([key]) => skipped[key] > 0);
  if (rows.length === 0) return null;

  return (
    <Stack gap="r6">
      <Text variant="body-2" weight="semibold">
        Not imported
      </Text>
      <Text variant="body-3" color="muted">
        These items travel in exports for archival value but are never re-created by an import:
        webhooks and invitations carry secrets, activity history can&apos;t be honestly replayed,
        and attachment files don&apos;t round-trip in the manifest.
      </Text>
      <BorderedList>
        {rows.map(([key, label]) => (
          <KeyValueRow key={key} label={label} value={skipped[key]} />
        ))}
      </BorderedList>
    </Stack>
  );
}

function WarningsList({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <Alert variant="warning">
      <Stack gap="r6">
        {warnings.map((warning) => (
          <span key={warning}>{warning}</span>
        ))}
      </Stack>
    </Alert>
  );
}

function ExportCard({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const [includeActivity, setIncludeActivity] = useState(false);
  const onlineOnly = useOnlineOnly();

  const exportUrl = `/api/workspaces/${workspaceId}/export${
    includeActivity ? "?includeActivity=true" : ""
  }`;
  const download = useMutation({ mutationFn: () => downloadWhenEditsAreSaved(exportUrl) });

  return (
    <Card>
      <Stack gap="r4">
        <Text variant="h5">Export</Text>
        <Text variant="body-2" color="secondary">
          Download everything in this workspace — projects, task groups, tasks, subtasks, comments
          and labels — as a single JSON file you can archive or import into another workspace later.
        </Text>

        <Row gap="r5" align="center">
          <Checkbox
            id="export-include-activity"
            checked={includeActivity}
            onChange={(e) => setIncludeActivity(e.target.checked)}
            disabled={!canManage}
          />
          <Label htmlFor="export-include-activity">Include activity history</Label>
        </Row>
        <Text variant="body-3" color="muted">
          Activity history is kept for archival value and can grow the file considerably. It is
          never replayed by an import.
        </Text>

        <div>
          <Button
            disabled={!canManage || onlineOnly.disabled}
            title={onlineOnly.title}
            aria-busy={download.isPending || undefined}
            onClick={() => !download.isPending && download.mutate()}
          >
            Download workspace (JSON)
          </Button>
        </div>

        {download.error && (
          <Alert variant="error">
            {apiErrorMessage(download.error, "Failed to export the workspace")}
          </Alert>
        )}

        <Alert variant="info">
          Attachments are referenced by URL in the export manifest — their files are not bundled
          into the download. Download any attachments you need while this workspace is still
          accessible.
        </Alert>

        <Text variant="body-3" color="muted">
          Export tasks as CSV from each project&apos;s settings.
        </Text>
      </Stack>
    </Card>
  );
}

function ImportCard({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const onlineOnly = useOnlineOnly();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const queryClient = useQueryClient();

  const postImport = useCallback(
    (toUpload: File, dryRun: boolean) => {
      const body = new FormData();
      body.append("file", toUpload);
      const query = dryRun ? "?dryRun=true" : "";
      return api.post<ImportResponse>(`/api/workspaces/${workspaceId}/import${query}`, body);
    },
    [workspaceId]
  );

  const previewMutation = useMutation({
    mutationFn: (toUpload: File) => postImport(toUpload, true),
    onSuccess: (response) => {
      if (response.dryRun) setPreview(response);
    },
  });

  const commitMutation = useMutation({
    mutationFn: (toUpload: File) => postImport(toUpload, false),
    onSuccess: (response) => {
      if (!response.dryRun) {
        setResult(response);
        setPreview(null);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.workspaces.projects(workspaceId),
        });
      }
    },
  });

  const { reset: resetPreviewMutation } = previewMutation;
  const { reset: resetCommitMutation } = commitMutation;

  const resetImport = useCallback(() => {
    setFile(null);
    setUploadError(null);
    setPreview(null);
    setResult(null);
    resetPreviewMutation();
    resetCommitMutation();
  }, [resetPreviewMutation, resetCommitMutation]);

  const handleFilesSelected = useCallback(
    (files: File[]) => {
      const selected = files[0];
      if (!selected) return;
      resetImport();

      const isJson =
        selected.name.toLowerCase().endsWith(".json") || selected.type === "application/json";
      if (!isJson) {
        setUploadError("That doesn't look like a .json export file.");
        return;
      }
      if (selected.size > MAX_IMPORT_FILE_BYTES) {
        setUploadError(`File is too large — the limit is ${formatBytes(MAX_IMPORT_FILE_BYTES)}.`);
        return;
      }

      setFile(selected);
      previewMutation.mutate(selected);
    },
    [resetImport, previewMutation]
  );

  const showReport = result !== null;
  const showPreview = !showReport && preview !== null && file !== null;
  const projectCount = preview?.counts.projects ?? 0;

  return (
    <Card>
      <Stack gap="r4">
        <Text variant="h5">Import</Text>
        <Text variant="body-2" color="secondary">
          Import a Cadence workspace export or a Trello board export (JSON file). Imported content
          is created as new projects in this workspace — nothing existing is modified or
          overwritten.
        </Text>

        {!canManage && (
          <Text variant="body-3" color="muted">
            Importing data requires the owner or admin role in this workspace.
          </Text>
        )}

        {showReport && result !== null && (
          <Stack gap="r4">
            {result.failedProjects.length === 0 ? (
              <Alert variant="success">
                Imported {plural(result.counts.projects, "project")} successfully.
              </Alert>
            ) : (
              <Alert variant="warning">
                Imported {plural(result.counts.projects, "project")}; {result.failedProjects.length}{" "}
                failed and {result.failedProjects.length === 1 ? "was" : "were"} rolled back.
              </Alert>
            )}

            <CountsTable counts={result.counts} />

            {result.failedProjects.length > 0 && (
              <Stack gap="r6">
                <Text variant="body-2" weight="semibold">
                  Failed projects
                </Text>
                <BorderedList tone="error">
                  {result.failedProjects.map((failed) => (
                    <li key={failed.name} className="px-r4 py-r5">
                      <Text variant="body-2" weight="semibold">
                        {failed.name}
                      </Text>
                      <Text variant="body-3" color="muted">
                        {failed.error}
                      </Text>
                    </li>
                  ))}
                </BorderedList>
                <Text variant="body-3" color="muted">
                  Failed projects were fully rolled back. Successfully imported projects will be
                  duplicated if you import the same file again.
                </Text>
              </Stack>
            )}

            <SkippedSummary skipped={result.skipped} />
            <WarningsList warnings={result.warnings} />

            <div>
              <Button type="button" variant="secondary" onClick={resetImport}>
                Import another file
              </Button>
            </div>
          </Stack>
        )}

        {showPreview && preview !== null && file !== null && (
          <Stack gap="r4">
            <Row justify="between" align="center" gap="r4">
              <Row gap="r5" align="center" className="min-w-0">
                <Badge variant="info">{SOURCE_FORMAT_LABELS[preview.sourceFormat]}</Badge>
                <Text variant="body-2" color="secondary" className="truncate">
                  Preview of <span className="font-semibold text-fg-primary">{file.name}</span>
                </Text>
              </Row>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetImport}
                disabled={commitMutation.isPending}
              >
                Choose another file
              </Button>
            </Row>

            <CountsTable counts={preview.counts} />

            {preview.unmatchedUsers.length > 0 && (
              <Stack gap="r6">
                <Text variant="body-2" weight="semibold">
                  Unmatched people
                </Text>
                <Text variant="body-3" color="muted">
                  These people aren&apos;t members of this workspace, so their assignments and
                  authorship will be imported as unassigned. Invite them first if you want their
                  work re-linked.
                </Text>
                <BorderedList>
                  {preview.unmatchedUsers.map((unmatched) => (
                    <li
                      key={unmatched.email}
                      className="flex items-center justify-between gap-r4 px-r4 py-r5 min-w-0"
                    >
                      <Text variant="body-2" className="truncate">
                        {unmatched.name} <span className="text-fg-muted">({unmatched.email})</span>
                      </Text>
                      <Text variant="body-3" color="muted" className="shrink-0">
                        {plural(unmatched.taskCount, "task")}
                      </Text>
                    </li>
                  ))}
                </BorderedList>
              </Stack>
            )}

            <SkippedSummary skipped={preview.skipped} />
            <WarningsList warnings={preview.warnings} />

            {commitMutation.isError && (
              <Alert variant="error">{importErrorMessage(commitMutation.error)}</Alert>
            )}
          </Stack>
        )}

        {!showReport && !showPreview && (
          <Stack gap="r5">
            <FileUpload
              onFilesSelected={handleFilesSelected}
              disabled={!canManage || onlineOnly.disabled}
              hint={
                onlineOnly.online
                  ? `.json export file, up to ${formatBytes(MAX_IMPORT_FILE_BYTES)}`
                  : "Importing needs a connection."
              }
              uploading={previewMutation.isPending}
              error={uploadError}
            />
            {previewMutation.isError && (
              <Alert variant="error">{importErrorMessage(previewMutation.error)}</Alert>
            )}
          </Stack>
        )}

        {!showReport && (
          <Row justify="end">
            <Button
              type="button"
              onClick={() => {
                if (file !== null) commitMutation.mutate(file);
              }}
              disabled={
                !canManage || preview === null || commitMutation.isPending || onlineOnly.disabled
              }
              title={onlineOnly.title}
            >
              {commitMutation.isPending
                ? "Importing…"
                : preview !== null
                  ? `Import ${plural(projectCount, "project")}`
                  : "Import"}
            </Button>
          </Row>
        )}
      </Stack>
    </Card>
  );
}

export default function WorkspaceData() {
  const { workspace } = useWorkspace();
  useDocumentTitle(`${workspace.name} — Data`);
  const { canManageWorkspace } = useWorkspacePermissions();

  return (
    <Container size="lg">
      <Stack gap="r3" className="py-r2">
        <Breadcrumbs>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
            {workspace.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/settings`}>Settings</Breadcrumbs.Item>
          <Breadcrumbs.Item current>Data</Breadcrumbs.Item>
        </Breadcrumbs>
        <Text variant="h3">Workspace Settings</Text>
        <SettingsNav basePath={`/w/${workspace.slug}/settings`} />

        <AdminOnlyNotice>
          Only workspace owners and admins can export or import workspace data. Ask a workspace
          admin if you need a copy of this workspace.
        </AdminOnlyNotice>

        <ExportCard workspaceId={workspace.id} canManage={canManageWorkspace} />
        <ImportCard workspaceId={workspace.id} canManage={canManageWorkspace} />
      </Stack>
    </Container>
  );
}
