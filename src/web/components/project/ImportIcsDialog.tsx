import { useCallback, useMemo, useState } from "react";

import { type ParsedEvent, parseICS, type ParseICSResult } from "@/shared/lib/ics-parse";
import type { ImportTaskItem } from "@/shared/schemas/task";
import { FormActions, Label, Select } from "@/web/components/form";
import { Row, Stack } from "@/web/components/layout";
import { useOnlineOnly } from "@/web/components/sync/use-online-only";
import { Alert } from "@/web/components/ui/Alert";
import { Button } from "@/web/components/ui/Button";
import { Dialog } from "@/web/components/ui/Dialog";
import { FileUpload } from "@/web/components/ui/FileUpload";
import { Text } from "@/web/components/ui/Text";
import { useToast } from "@/web/components/ui/ToastContext";
import { useProject } from "@/web/contexts/ProjectContext";
import { api } from "@/web/lib/api/client";
import { whenEditsAreSaved } from "@/web/lib/api/client-saved-edits";
import { sortByPosition } from "@/web/lib/sort-by-position";

export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;

const MAX_IMPORT_TASKS = 500;

const PREVIEW_ROW_LIMIT = 10;

interface ImportResult {
  created: number;
  skipped: number;
  total: number;
}

function toImportItem(event: ParsedEvent): ImportTaskItem {
  const item: ImportTaskItem = { title: event.summary.slice(0, 200) };
  if (event.description) {
    item.description = event.description.slice(0, 5000);
  }
  if (event.uid && event.uid.length <= 512) {
    item.sourceUid = event.uid;
  }
  if (event.startDate && event.endDate) {
    if (event.startDate === event.endDate) {
      item.dueDate = event.endDate;
    } else {
      item.startDate = event.startDate;
      item.dueDate = event.endDate;
    }
  }
  return item;
}

function importResultMessage(created: number, skipped: number): string {
  const base = `Imported ${created} task${created === 1 ? "" : "s"}`;
  if (skipped === 0) return base;
  return `${base} (${skipped} duplicate${skipped === 1 ? "" : "s"} skipped)`;
}

function formatDay(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatEventDates(event: ParsedEvent): string {
  if (!event.startDate || !event.endDate) return "No date";
  if (event.startDate === event.endDate) return formatDay(event.startDate);
  return `${formatDay(event.startDate)} – ${formatDay(event.endDate)}`;
}

interface ImportIcsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ImportIcsDialog({ open, onClose }: ImportIcsDialogProps) {
  const { project, taskGroups, refetchTasks } = useProject();
  const { toast } = useToast();

  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParseICSResult | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [emptyFile, setEmptyFile] = useState(false);
  const [groupChoice, setGroupChoice] = useState("");
  const [importing, setImporting] = useState(false);
  const onlineOnly = useOnlineOnly();

  const sortedGroups = useMemo(() => sortByPosition(taskGroups), [taskGroups]);
  const selectedGroupId = groupChoice !== "" ? groupChoice : (sortedGroups[0]?.id ?? "");

  const events = parsed?.events ?? [];
  const warnings = parsed?.warnings ?? [];
  const importCount = Math.min(events.length, MAX_IMPORT_TASKS);

  const resetFile = useCallback(() => {
    setFileName(null);
    setParsed(null);
    setUploadError(null);
    setEmptyFile(false);
  }, []);

  const handleDialogClose = useCallback(() => {
    resetFile();
    setGroupChoice("");
    onClose();
  }, [resetFile, onClose]);

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      resetFile();

      const isIcs = file.name.toLowerCase().endsWith(".ics") || file.type === "text/calendar";
      if (!isIcs) {
        setUploadError("That doesn't look like an .ics calendar file.");
        return;
      }
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setUploadError("File is too large — the limit is 1 MB.");
        return;
      }

      let text: string;
      try {
        text = await file.text();
      } catch {
        setUploadError("Couldn't read the file. Please try again.");
        return;
      }

      const result = parseICS(text);
      if (result.events.length === 0) {
        setEmptyFile(true);
        return;
      }
      setFileName(file.name);
      setParsed(result);
    },
    [resetFile]
  );

  const handleImport = useCallback(async () => {
    if (!parsed || importing || selectedGroupId === "") return;
    setImporting(true);
    try {
      await whenEditsAreSaved();
      const tasks = parsed.events.slice(0, MAX_IMPORT_TASKS).map(toImportItem);
      const result = await api.post<ImportResult>(`/api/projects/${project.id}/tasks/import`, {
        taskGroupId: selectedGroupId,
        tasks,
      });
      toast(importResultMessage(result.created, result.skipped), { variant: "success" });
      refetchTasks();
      handleDialogClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to import calendar.", {
        variant: "error",
      });
    } finally {
      setImporting(false);
    }
  }, [parsed, importing, selectedGroupId, project.id, toast, refetchTasks, handleDialogClose]);

  return (
    <Dialog open={open} onClose={handleDialogClose}>
      <Stack gap="r4">
        <Stack gap="r6">
          <Text variant="h4">Import calendar</Text>
          <Text variant="body-2" color="secondary">
            Add the events from an .ics calendar file to this project as tasks.
          </Text>
        </Stack>

        {parsed === null ? (
          <Stack gap="r5">
            <FileUpload
              onFilesSelected={(files) => {
                void handleFilesSelected(files);
              }}
              error={uploadError}
              hint=".ics calendar file, up to 1 MB"
            />
            {emptyFile && (
              <Alert variant="warning">
                This file doesn&apos;t contain any readable events. Try exporting it again from your
                calendar app, then pick the new file.
              </Alert>
            )}
          </Stack>
        ) : (
          <Stack gap="r4">
            <Row justify="between" align="center" gap="r4">
              <Text variant="body-2" color="secondary" className="truncate">
                {events.length} event{events.length === 1 ? "" : "s"} found in{" "}
                <span className="font-semibold text-fg-primary">{fileName}</span>
              </Text>
              <Button type="button" variant="ghost" size="sm" onClick={resetFile}>
                Choose another file
              </Button>
            </Row>

            {warnings.length > 0 && (
              <Alert variant="warning">
                {warnings.length} event{warnings.length === 1 ? "" : "s"} couldn&apos;t be read and
                will be left out.
              </Alert>
            )}

            {events.length > MAX_IMPORT_TASKS && (
              <Alert variant="warning">
                Imports are limited to {MAX_IMPORT_TASKS} tasks at a time — only the first{" "}
                {MAX_IMPORT_TASKS} events will be imported.
              </Alert>
            )}

            <ul className="max-h-64 overflow-y-auto rounded-md border border-border-default divide-y divide-border-default/40">
              {events.slice(0, PREVIEW_ROW_LIMIT).map((event, i) => (
                <li
                  key={`${event.uid ?? "no-uid"}-${i}`}
                  className="flex items-center justify-between gap-r4 px-r4 py-r5 min-w-0"
                >
                  <Text variant="body-2" className="truncate">
                    {event.summary}
                  </Text>
                  <Text variant="body-3" color="muted" className="shrink-0">
                    {formatEventDates(event)}
                  </Text>
                </li>
              ))}
            </ul>
            {events.length > PREVIEW_ROW_LIMIT && (
              <Text variant="body-3" color="muted">
                + {events.length - PREVIEW_ROW_LIMIT} more event
                {events.length - PREVIEW_ROW_LIMIT === 1 ? "" : "s"}
              </Text>
            )}

            {sortedGroups.length === 0 ? (
              <Alert variant="error">
                This project has no task groups yet — create one before importing.
              </Alert>
            ) : (
              <Stack gap="r6">
                <Label htmlFor="import-ics-group">Add tasks to</Label>
                <Select
                  id="import-ics-group"
                  value={selectedGroupId}
                  onChange={(e) => setGroupChoice(e.target.value)}
                >
                  {sortedGroups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </Select>
              </Stack>
            )}

            <Text variant="body-3" color="muted">
              Re-importing the same file skips events it has already created, matched by each
              event&apos;s unique ID. Events without an ID are always created again.
            </Text>
          </Stack>
        )}

        <FormActions>
          <Button type="button" variant="ghost" onClick={handleDialogClose} disabled={importing}>
            Cancel
          </Button>
          {parsed !== null && (
            <Button
              type="button"
              onClick={() => {
                void handleImport();
              }}
              disabled={importing || selectedGroupId === "" || onlineOnly.disabled}
              title={onlineOnly.title}
            >
              {importing
                ? "Importing…"
                : `Import ${importCount} task${importCount === 1 ? "" : "s"}`}
            </Button>
          )}
        </FormActions>
      </Stack>
    </Dialog>
  );
}
