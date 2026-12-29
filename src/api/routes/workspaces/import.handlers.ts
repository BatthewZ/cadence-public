import type { Context } from "hono";

import type { ImportPreview, ImportResult } from "../../../shared/schemas/workspace-import";
import type { AppEnv } from "../../env";
import { recordWorkspaceDataEvent } from "../../lib/audit-log";
import { errorResponse } from "../../lib/error-response";
import { requireParam } from "../../lib/params";
import { uploadedFile } from "../../lib/uploaded-file";
import { executeImport, previewImport } from "./import/executor";
import { parseImportFile } from "./import/parse";

export async function importWorkspaceData(c: Context<AppEnv>) {
  const db = c.get("db");
  const user = c.get("user")!;
  const workspaceId = requireParam(c, "workspaceId");

  const dryRunParam = c.req.query("dryRun");
  const dryRun = dryRunParam === "1" || dryRunParam === "true";

  const file = await uploadedFile(c);
  if (!file) {
    return errorResponse(
      c,
      'No file provided. Upload the export file in a "file" form field.',
      400
    );
  }

  const raw = await file.arrayBuffer();
  const parsed = parseImportFile(raw);

  if (!parsed.ok) {
    const status = parsed.reason === "too-large" ? 413 : 400;
    return errorResponse(c, parsed.errors[0] ?? "The import file could not be processed.", status, {
      errors: parsed.errors,
    });
  }

  const SUBREQUEST_WARNING_PROJECT_COUNT = 40;
  const budgetWarnings =
    parsed.doc.projects.length > SUBREQUEST_WARNING_PROJECT_COUNT
      ? [
          `This file contains ${parsed.doc.projects.length} projects. Imports of more than ${SUBREQUEST_WARNING_PROJECT_COUNT} projects may exceed Cloudflare's Free-plan subrequest budget — consider splitting the file or importing in stages.`,
        ]
      : [];

  if (dryRun) {
    const preview = await previewImport(db, workspaceId, parsed.doc);
    const response: ImportPreview = {
      dryRun: true,
      sourceFormat: parsed.sourceFormat,
      counts: preview.counts,
      unmatchedUsers: preview.unmatchedUsers,
      skipped: parsed.skipped,
      warnings: [...parsed.warnings, ...budgetWarnings, ...preview.warnings],
    };
    return c.json(response);
  }

  const report = await executeImport(db, workspaceId, user.id, parsed.doc);

  recordWorkspaceDataEvent(c, {
    workspaceId,
    actorUserId: user.id,
    action: "import",
    metadata: {
      sourceFormat: parsed.sourceFormat,
      ...report.counts,
      failedProjects: report.failedProjects.length,
    },
  });

  const response: ImportResult = {
    dryRun: false,
    sourceFormat: parsed.sourceFormat,
    counts: report.counts,
    unmatchedUsers: report.unmatchedUsers,
    skipped: parsed.skipped,
    warnings: [...parsed.warnings, ...budgetWarnings, ...report.warnings],
    failedProjects: report.failedProjects,
  };
  return c.json(response);
}
