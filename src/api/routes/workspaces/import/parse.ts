import type { z } from "zod";

import {
  EXPORT_FORMAT,
  MAX_IMPORT_FILE_BYTES,
  workspaceExportSchema,
} from "../../../../shared/schemas/workspace-export";
import type {
  ImportDocument,
  ImportSkipped,
  ImportSourceFormat,
} from "../../../../shared/schemas/workspace-import";
import { importDocumentSchema } from "../../../../shared/schemas/workspace-import";
import { trelloBoardSchema, trelloToImportDocument } from "./trello";

export interface ParsedImport {
  ok: true;
  sourceFormat: ImportSourceFormat;
  doc: ImportDocument;
  skipped: ImportSkipped;
  warnings: string[];
}

export interface ImportParseFailure {
  ok: false;
  reason: "too-large" | "invalid-json" | "unsupported-format" | "invalid-document";
  errors: string[];
}

export type ParseImportResult = ParsedImport | ImportParseFailure;

const MAX_REPORTED_ERRORS = 25;

export function sniffFormat(value: unknown): ImportSourceFormat | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (obj.format === EXPORT_FORMAT) {
    return "cadence";
  }
  if (
    typeof obj.id === "string" &&
    typeof obj.name === "string" &&
    Array.isArray(obj.lists) &&
    Array.isArray(obj.cards)
  ) {
    return "trello";
  }
  return null;
}

export function parseImportFile(raw: string | Uint8Array | ArrayBuffer): ParseImportResult {
  const size = byteLength(raw);
  if (size > MAX_IMPORT_FILE_BYTES) {
    const maxMb = Math.floor(MAX_IMPORT_FILE_BYTES / (1024 * 1024));
    return {
      ok: false,
      reason: "too-large",
      errors: [`Import file is ${formatBytes(size)}, which exceeds the ${maxMb} MB limit.`],
    };
  }

  const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      reason: "invalid-json",
      errors: [`The file is not valid JSON: ${errorMessage(err)}`],
    };
  }

  const format = sniffFormat(parsed);
  if (format === null) {
    return {
      ok: false,
      reason: "unsupported-format",
      errors: [
        'Unsupported file format. Expected a Cadence workspace export (a JSON document with format: "cadence.workspace") or a Trello board export (Board menu → Print/Export → JSON).',
      ],
    };
  }

  return format === "cadence" ? parseCadence(parsed) : parseTrello(parsed);
}

function parseCadence(parsed: unknown): ParseImportResult {
  const file = workspaceExportSchema.safeParse(parsed);
  if (!file.success) return invalidDocument(formatZodIssues(file.error));

  const { users, projects, webhooks, teams, invitations } = file.data;
  return acceptDocument({
    sourceFormat: "cadence",
    doc: { users, projects },
    envelopeSkips: {
      webhooks: webhooks.length,
      teams: teams.length,
      invitations: invitations.length,
      closedItems: 0,
    },
    warnings: [],
  });
}

function parseTrello(parsed: unknown): ParseImportResult {
  const board = trelloBoardSchema.safeParse(parsed);
  if (!board.success) return invalidDocument(formatZodIssues(board.error));

  const { document, closedItemsSkipped, warnings } = trelloToImportDocument(board.data);
  const doc = importDocumentSchema.safeParse(document);
  if (!doc.success) return invalidDocument(formatZodIssues(doc.error));

  return acceptDocument({
    sourceFormat: "trello",
    doc: doc.data,
    envelopeSkips: { webhooks: 0, teams: 0, invitations: 0, closedItems: closedItemsSkipped },
    warnings,
  });
}

function acceptDocument({
  sourceFormat,
  doc,
  envelopeSkips,
  warnings,
}: {
  sourceFormat: ImportSourceFormat;
  doc: ImportDocument;
  envelopeSkips: Omit<ImportSkipped, "attachments" | "activity">;
  warnings: string[];
}): ParseImportResult {
  const integrityErrors = validateDocumentIntegrity(doc);
  if (integrityErrors.length > 0) return invalidDocument(integrityErrors);

  return {
    ok: true,
    sourceFormat,
    doc,
    skipped: { ...envelopeSkips, ...countDocSkips(doc) },
    warnings: [...warnings, ...buildParseWarnings(doc)],
  };
}

function invalidDocument(errors: string[]): ImportParseFailure {
  return { ok: false, reason: "invalid-document", errors };
}

export function validateDocumentIntegrity(doc: ImportDocument): string[] {
  const errors: string[] = [];

  const seenRefs = new Set<string>();
  for (const u of doc.users) {
    if (seenRefs.has(u.ref)) {
      errors.push(`users: duplicate ref "${u.ref}" — user matching would be ambiguous`);
    }
    seenRefs.add(u.ref);
  }

  doc.projects.forEach((p, pi) => {
    const groupIds = new Set(p.taskGroups.map((g) => g.id));
    p.tasks.forEach((t, ti) => {
      if (errors.length >= MAX_REPORTED_ERRORS) return;
      if (!groupIds.has(t.taskGroupId)) {
        errors.push(
          `projects[${pi}].tasks[${ti}] ("${t.title}"): references task group "${t.taskGroupId}", which does not exist in project "${p.name}"`
        );
      }
    });
  });

  return errors.slice(0, MAX_REPORTED_ERRORS);
}

function countDocSkips(doc: ImportDocument): { attachments: number; activity: number } {
  let attachments = 0;
  let activity = 0;
  for (const p of doc.projects) {
    for (const t of p.tasks) {
      attachments += t.attachments.length;
      activity += t.activity?.length ?? 0;
    }
  }
  return { attachments, activity };
}

function buildParseWarnings(doc: ImportDocument): string[] {
  const warnings: string[] = [];
  let coverImages = 0;
  for (const p of doc.projects) {
    if (p.coverImage) coverImages += 1;
    for (const t of p.tasks) {
      if (t.coverImage) coverImages += 1;
    }
  }
  if (coverImages > 0) {
    warnings.push(
      `${coverImages} uploaded cover image${coverImages === 1 ? "" : "s"} will not be imported — binary content does not round-trip; download them from the source instance via the manifest URLs.`
    );
  }
  return warnings;
}

function formatZodIssues(error: z.ZodError): string[] {
  const lines = error.issues
    .slice(0, MAX_REPORTED_ERRORS)
    .map((issue) =>
      issue.path.length > 0 ? `${formatPath(issue.path)}: ${issue.message}` : issue.message
    );
  const remaining = error.issues.length - MAX_REPORTED_ERRORS;
  if (remaining > 0) {
    lines.push(`…and ${remaining} more issue${remaining === 1 ? "" : "s"}`);
  }
  return lines;
}

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else {
      out = out === "" ? String(seg) : `${out}.${String(seg)}`;
    }
  }
  return out;
}

function byteLength(raw: string | Uint8Array | ArrayBuffer): number {
  if (typeof raw !== "string") {
    return raw.byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
