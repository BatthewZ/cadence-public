import { z } from "zod";

import {
  INVITATION_STATUSES,
  PROJECT_ROLES,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TEAM_ROLES,
  WORKSPACE_ROLES,
} from "../types/roles";
import { THEMES } from "../types/theme";
import { WEBHOOK_EVENT_TYPES } from "../types/webhook";
import { dateRangeError, hasFourDigitUtcYear, recurrenceRuleSchema } from "./task";
import { storedUnsplashCoverPayloadSchema } from "./unsplash";

export const EXPORT_FORMAT = "cadence.workspace";
export const EXPORT_FORMAT_VERSION = 1;

export const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;

const userRef = z.string().min(1);

// Not z.uuid(): converted Trello files hold Trello ids.
const sourceId = z.string().min(1);

const downloadPath = z.string().min(1).meta({
  description: "Path that serves the file, on the server it was exported from",
  example: "/api/uploads/task-attachment/user-id/4f1c2d3e.pdf",
});

const isoDateTime = z.iso.datetime({ offset: true }).refine(hasFourDigitUtcYear, {
  message: "Date must fall within the years 0001 to 9999 in UTC",
  when: ({ issues }) => issues.length === 0,
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const exportUserSchema = z.object({
  ref: userRef.describe("What every `...Ref` in the file points to"),
  email: z.email(),
  name: z.string(),
});

export const exportSubtaskSchema = z.object({
  title: z.string().min(1).max(200),
  completed: z.boolean(),
  position: z.string().min(1).describe("Sorts the subtasks of a task"),
  createdAt: isoDateTime,
});

export const exportCommentSchema = z.object({
  body: z.string().min(1).max(5000),
  authorRef: userRef.nullable().describe("Null if the author's account is deleted"),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const exportAttachmentSchema = z.object({
  filename: z.string().min(1),
  mimeType: z.string().min(1),
  size: z.number().int().min(0).describe("In bytes"),
  key: z.string().min(1).meta({ example: "task-attachment/user-id/4f1c2d3e.pdf" }),
  url: downloadPath,
});

export const exportCoverImageSchema = z.object({
  key: z.string().min(1).max(500),
  url: downloadPath,
  position: z
    .number()
    .int()
    .min(0)
    .max(100)
    .nullable()
    .describe("Vertical position of the image, 0 to 100"),
});

export const exportActivitySchema = z.object({
  actorRef: userRef.nullable().describe("Null if the person's account is deleted"),
  action: z.string().min(1),
  field: z.string().nullable(),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  createdAt: isoDateTime,
});

export const exportTaskSchema = z
  .object({
    id: sourceId,
    taskGroupId: sourceId.describe("One of the project's `taskGroups`"),
    title: z.string().min(1).max(200),
    description: z.string().max(5000).nullable(),
    assigneeRef: userRef.nullable(),
    priority: z.enum(TASK_PRIORITIES),
    completed: z.boolean(),
    completedAt: isoDateTime.nullable(),
    completedByRef: userRef.nullable(),
    startDate: isoDateTime.nullable(),
    dueDate: isoDateTime.nullable(),
    cost: z.number().int().min(0).nullable().describe("In cents"),
    icon: z.string().max(50).nullable(),
    coverImage: exportCoverImageSchema.nullable(),
    coverUnsplash: storedUnsplashCoverPayloadSchema.nullable(),
    recurrenceRule: recurrenceRuleSchema.nullable(),
    recurrenceParentId: sourceId.nullable().describe("The task this one was repeated from"),
    recurrenceSeriesId: sourceId.nullable(),
    sourceUid: z
      .string()
      .min(1)
      .max(512)
      .nullable()
      .describe("The iCalendar `UID` of an imported event"),
    position: z.string().min(1).describe("Sorts the tasks of a task group"),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
    labelIds: z.array(sourceId).describe("Some of the project's `labels`"),
    subtasks: z.array(exportSubtaskSchema),
    comments: z.array(exportCommentSchema),
    attachments: z.array(exportAttachmentSchema),
    activity: z.array(exportActivitySchema).optional().describe("Only with `includeActivity`"),
  })
  .superRefine((data, ctx) => {
    const message = dateRangeError(data.startDate, data.dueDate);
    if (message) {
      ctx.addIssue({ code: "custom", path: ["startDate"], message });
    }
  });

export const exportTaskGroupSchema = z.object({
  id: sourceId,
  name: z.string().min(1).max(100),
  color: hexColor.nullable(),
  isCompletionGroup: z.boolean(),
  position: z.string().min(1).describe("Sorts the task groups of a project"),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const exportLabelSchema = z.object({
  id: sourceId,
  name: z.string().min(1).max(30),
  color: hexColor,
  createdAt: isoDateTime,
});

export const exportProjectMemberSchema = z.object({
  userRef,
  role: z.enum(PROJECT_ROLES),
});

export const exportProjectSchema = z.object({
  id: sourceId,
  name: z.string().min(1).max(100),
  description: z.string().max(1000).nullable(),
  status: z.enum(PROJECT_STATUSES),
  icon: z.string().max(50).nullable(),
  coverImage: exportCoverImageSchema.nullable(),
  coverUnsplash: storedUnsplashCoverPayloadSchema.nullable(),
  theme: z.enum(THEMES).nullable(),
  budget: z.number().int().min(0).nullable().describe("In cents"),
  autoAssignCreator: z.boolean(),
  position: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  members: z.array(exportProjectMemberSchema),
  taskGroups: z.array(exportTaskGroupSchema),
  labels: z.array(exportLabelSchema),
  tasks: z.array(exportTaskSchema),
});

export const exportWorkspaceMemberSchema = z.object({
  userRef,
  role: z.enum(WORKSPACE_ROLES),
  joinedAt: isoDateTime,
});

export const exportTeamSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullable(),
  members: z.array(
    z.object({
      userRef,
      role: z.enum(TEAM_ROLES),
    })
  ),
});

export const exportWebhookSchema = z.strictObject({
  name: z.string().min(1).max(100),
  url: z.url(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1),
  active: z.boolean(),
  projectId: sourceId.nullable().describe("Null if it covers the whole workspace"),
});

export const exportInvitationSchema = z.strictObject({
  email: z.email(),
  role: z.enum(WORKSPACE_ROLES),
  status: z.enum(INVITATION_STATUSES),
});

export const workspaceExportSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  formatVersion: z.literal(EXPORT_FORMAT_VERSION),
  exportedAt: isoDateTime,
  exportedBy: z.email().describe("Email address of whoever made the file"),
  workspace: z.object({
    name: z.string().min(1).max(100),
    slug: z
      .string()
      .min(2)
      .max(50)
      .regex(/^[a-z0-9-]+$/),
    description: z.string().max(500).nullable(),
    theme: z.enum(THEMES).nullable(),
  }),
  users: z.array(exportUserSchema),
  members: z.array(exportWorkspaceMemberSchema),
  teams: z.array(exportTeamSchema),
  webhooks: z.array(exportWebhookSchema),
  invitations: z.array(exportInvitationSchema),
  projects: z.array(exportProjectSchema),
});

export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;
export type ExportedUser = z.infer<typeof exportUserSchema>;
export type ExportedTask = z.infer<typeof exportTaskSchema>;
export type ExportedTaskGroup = z.infer<typeof exportTaskGroupSchema>;
export type ExportedLabel = z.infer<typeof exportLabelSchema>;
export type ExportedProject = z.infer<typeof exportProjectSchema>;
export type ExportedSubtask = z.infer<typeof exportSubtaskSchema>;
export type ExportedComment = z.infer<typeof exportCommentSchema>;
export type ExportedAttachment = z.infer<typeof exportAttachmentSchema>;
export type ExportedActivity = z.infer<typeof exportActivitySchema>;
export type ExportedCoverImage = z.infer<typeof exportCoverImageSchema>;
