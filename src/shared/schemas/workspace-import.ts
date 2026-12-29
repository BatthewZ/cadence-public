import { z } from "zod";

import { exportProjectSchema, exportUserSchema } from "./workspace-export";

export const IMPORT_SOURCE_FORMATS = ["cadence", "trello"] as const;
export type ImportSourceFormat = (typeof IMPORT_SOURCE_FORMATS)[number];

export const importDocumentSchema = z.object({
  users: z.array(exportUserSchema),
  projects: z.array(exportProjectSchema),
});

export type ImportDocument = z.infer<typeof importDocumentSchema>;

const countSchema = z.number().int().min(0);

export const importCountsSchema = z.object({
  projects: countSchema,
  taskGroups: countSchema,
  tasks: countSchema,
  labels: countSchema,
  subtasks: countSchema,
  comments: countSchema,
});

export const importSkippedSchema = z.object({
  webhooks: countSchema,
  teams: countSchema,
  invitations: countSchema,
  attachments: countSchema.describe("Files, which an export only lists"),
  activity: countSchema,
  closedItems: countSchema.describe("Archived Trello lists and cards"),
});

export const importUnmatchedUserSchema = z.object({
  email: z.email(),
  name: z.string(),
  taskCount: countSchema.describe("Tasks they were assigned, completed or commented on"),
});

export const importFailedProjectSchema = z.object({
  name: z.string(),
  error: z.string(),
});

const importReportBase = {
  sourceFormat: z.enum(IMPORT_SOURCE_FORMATS).describe("The kind of file it was"),
  counts: importCountsSchema.describe("What was created, or would be by a real import"),
  unmatchedUsers: z
    .array(importUnmatchedUserSchema)
    .describe("People in the file who aren't members of this workspace"),
  skipped: importSkippedSchema.describe("What the file has that is never imported"),
  warnings: z
    .array(z.string())
    .meta({ description: "What had to be changed to fit, such as shortened titles", example: [] }),
} as const;

export const importPreviewSchema = z.object({
  dryRun: z.literal(true),
  ...importReportBase,
});

export const importResultSchema = z.object({
  dryRun: z.literal(false),
  ...importReportBase,
  failedProjects: z
    .array(importFailedProjectSchema)
    .meta({ description: "Projects that failed and were left out completely", example: [] }),
});

export const importResponseSchema = z.discriminatedUnion("dryRun", [
  importPreviewSchema,
  importResultSchema,
]);

export type ImportCounts = z.infer<typeof importCountsSchema>;
export type ImportSkipped = z.infer<typeof importSkippedSchema>;
export type ImportUnmatchedUser = z.infer<typeof importUnmatchedUserSchema>;
export type ImportFailedProject = z.infer<typeof importFailedProjectSchema>;
export type ImportPreview = z.infer<typeof importPreviewSchema>;
export type ImportResult = z.infer<typeof importResultSchema>;
export type ImportResponse = z.infer<typeof importResponseSchema>;
