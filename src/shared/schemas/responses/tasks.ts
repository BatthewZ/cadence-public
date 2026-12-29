import { z } from "@hono/zod-openapi";

import { WRITE_ERROR_CODES } from "../../constants/offline-sync";
import { RECURRENCE_FREQUENCIES } from "../../types/recurrence";
import { TASK_PRIORITIES } from "../../types/roles";
import { recurrenceRuleSchema } from "../task";
import { apiErrorResponseSchema } from "./errors";
import { coverUnsplashResponseSchema, isoTimestamp, orNull } from "./fields";

const { shape: rule } = recurrenceRuleSchema;

const recurrenceRuleResponseSchema = z
  .object({
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    interval: z.number().int().meta(rule.interval.meta()!),
    daysOfWeek: z.array(z.number().int()).optional().meta(rule.daysOfWeek.meta()!),
    dayOfMonth: z.number().int().optional().meta(rule.dayOfMonth.meta()!),
    nthWeekday: z
      .object({ n: z.number().int(), day: z.number().int() })
      .optional()
      .meta(rule.nthWeekday.meta()!),
    endDate: z.string().optional().meta(rule.endDate.meta()!),
  })
  .nullable()
  .openapi("TaskRecurrenceRule");

const taskLabelInfoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    color: z.string(),
  })
  .openapi("TaskLabelInfo");

export const subtaskSchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    title: z.string(),
    completed: z.boolean(),
    position: z.string(),
    createdAt: isoTimestamp,
  })
  .openapi("Subtask");

const taskDay = (description: string) =>
  z
    .string()
    .nullable()
    .openapi({ description: `${description}. A date alone is midnight UTC.` });

export const taskSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    taskGroupId: z.uuid(),
    title: z.string(),
    description: z.string().nullable().openapi({ description: "Markdown" }),
    assigneeId: z.string().nullable(),
    priority: z.enum(TASK_PRIORITIES),
    completed: z.boolean(),
    completedAt: z.string().nullable(),
    completedBy: z.string().nullable().openapi({ description: "User ID" }),
    startDate: taskDay("When work starts"),
    dueDate: taskDay("When it is due"),
    cost: z.number().int().nullable().openapi({ description: "In cents" }),
    icon: z.string().nullable(),
    coverImageKey: z.string().nullable().optional().openapi({
      description:
        "Storage key of an uploaded cover, served at `/api/uploads/` followed by the key. Null when the cover is an Unsplash photo or there is none.",
    }),
    coverImagePosition: z.number().int().nullable().optional().openapi({
      description: "Vertical position of the cover image, 0 to 100",
    }),
    coverUnsplash: coverUnsplashResponseSchema.optional(),
    recurrenceRule: recurrenceRuleResponseSchema,
    recurrenceSeriesId: z.string().nullable().openapi({
      description: "The same for every occurrence of a recurring task",
    }),
    recurrenceParentId: z.string().nullable().openapi({
      description: "The task whose completion created this occurrence",
    }),
    sourceUid: z.string().nullable().openapi({
      description:
        "The iCalendar `UID` of the event the task was imported from. Null for any other task. It never changes, and copies don't have it.",
    }),
    position: z.string().openapi({
      description: "Fractional index. The tasks of a task group sort by it, compared as text.",
    }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Task");

export const taskListItemSchema = taskSchema
  .extend({
    assigneeName: z.string().nullable(),
    assigneeAvatarUrl: z.string().nullable(),
    subtaskCount: z.number().int().nonnegative(),
    subtaskCompletedCount: z.number().int().nonnegative(),
    commentCount: z.number().int().nonnegative(),
    attachmentCount: z.number().int().nonnegative(),
    labels: z.array(taskLabelInfoSchema),
    subtasks: z.array(subtaskSchema).optional().openapi({
      description: "Only with `include=subtasks`.",
    }),
  })
  .openapi("TaskListItem");

export const taskDetailSchema = taskSchema
  .extend({
    subtasks: z.array(subtaskSchema),
    commentCount: z.number().int().nonnegative(),
    labels: z.array(taskLabelInfoSchema),
  })
  .openapi("TaskDetail");

export const listTasksResponseSchema = z
  .object({
    tasks: z.array(taskListItemSchema),
  })
  .openapi("ListTasksResponse");

export const getTaskResponseSchema = z
  .object({
    task: taskDetailSchema,
  })
  .openapi("GetTaskResponse");

export const createTaskResponseSchema = z
  .object({
    task: taskSchema.extend({
      assigneeName: z.string().nullable(),
      assigneeAvatarUrl: z.string().nullable(),
    }),
  })
  .openapi("CreateTaskResponse");

export const updateTaskResponseSchema = z
  .object({
    task: taskSchema,
  })
  .openapi("UpdateTaskResponse");

const copiedTaskSchema = taskSchema
  .extend(
    taskListItemSchema.pick({
      subtaskCount: true,
      subtaskCompletedCount: true,
      commentCount: true,
      labels: true,
    }).shape
  )
  .openapi("CopiedTask");

export const duplicateTaskResponseSchema = z
  .object({ task: copiedTaskSchema })
  .openapi("DuplicateTaskResponse");

export const taskCompletionResponseSchema = z.object({
  task: taskSchema,
  nextRecurringTask: orNull(copiedTaskSchema).optional().openapi({
    description:
      "The next occurrence this request created, or null if it created none. Absent if the task was already completed.",
  }),
  removedRecurringTaskId: z.string().nullable().optional().openapi({
    description:
      "The untouched next occurrence this request deleted by reopening the task, or null if it deleted none. Absent if the task was already open.",
  }),
});

export const completeTaskResponseSchema = taskCompletionResponseSchema
  .omit({ removedRecurringTaskId: true })
  .openapi("CompleteTaskResponse");

export const uncompleteTaskResponseSchema = taskCompletionResponseSchema
  .omit({ nextRecurringTask: true })
  .openapi("UncompleteTaskResponse");

export const moveTaskResponseSchema = z
  .object({
    task: taskSchema,
    nextRecurringTask: orNull(copiedTaskSchema).optional().openapi({
      description: "The next occurrence this move created by completing the task, or null.",
    }),
    removedRecurringTaskId: z.string().nullable().optional().openapi({
      description:
        "The untouched next occurrence this move deleted by reopening the task, or null.",
    }),
  })
  .openapi("MoveTaskResponse");

export const descriptionConflictResponseSchema = apiErrorResponseSchema
  .extend({
    code: z.literal(WRITE_ERROR_CODES.descriptionConflict),
    task: taskDetailSchema,
  })
  .openapi("DescriptionConflictResponse");

export const subtaskResponseSchema = z
  .object({ subtask: subtaskSchema })
  .openapi("SubtaskResponse");

export const commentSchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    authorId: z.string().nullable().openapi({
      description: "Null once the author's account is deleted.",
    }),
    authorName: z.string(),
    body: z.string(),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Comment");

const nextCursor = z.string().nullable().openapi({
  description:
    "Send it as `cursor` to get the next page. Null when this page is not full, so a full last page is followed by an empty one.",
  example: "2025-01-15T09:30:00.000Z|770e8400-e29b-41d4-a716-446655440000",
});

export const commentResponseSchema = z
  .object({ comment: commentSchema })
  .openapi("CommentResponse");

export const listCommentsResponseSchema = z
  .object({ comments: z.array(commentSchema), nextCursor })
  .openapi("ListCommentsResponse");

export const activityChangeFields = {
  action: z.string().openapi({
    description:
      "`created`, `completed`, `reopened`, `moved`, `assigned`, `unassigned`, `title_changed`, `description_updated`, `priority_changed`, `start_date_changed`, `start_date_removed`, `due_date_changed`, `due_date_removed`, `recurrence_changed`, `recurrence_removed`, `label_added`, `label_removed`, `comment_added`, `comment_updated`, `comment_deleted`, `attachment_added` or `attachment_removed`. More may be added.",
    example: "priority_changed",
  }),
  field: z.string().nullable().openapi({
    description: "The task field that changed, when the action is about one.",
    example: "priority",
  }),
  oldValue: z.string().nullable().openapi({
    description:
      "The value before. A move has the task group's name, and a change of assignee the user's ID. Null where the action has no old value, as for a description.",
    example: "low",
  }),
  newValue: z.string().nullable().openapi({
    description:
      "The value after, of the same kind as `oldValue`. A label or attachment has its name, also when it is removed. A new comment has its first 100 characters. A copied, imported or recurring task says so.",
    example: "high",
  }),
};

const taskActivitySchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    actorId: z.string().nullable(),
    actorName: z.string().nullable().openapi({
      description: "Null once the actor's account is deleted.",
    }),
    actorImage: z.string().nullable(),
    ...activityChangeFields,
    createdAt: isoTimestamp,
    apiTokenId: z.string().nullable().openapi({
      description:
        "The API token that made the change. Null for a change made in a session, or once the token is deleted.",
    }),
    tokenName: z.string().nullable(),
  })
  .openapi("TaskActivity");

export const listTaskActivityResponseSchema = z
  .object({ activities: z.array(taskActivitySchema), nextCursor })
  .openapi("ListTaskActivityResponse");

const attachmentSchema = z
  .object({
    id: z.string(),
    uploadId: z.string(),
    filename: z.string(),
    mimeType: z.string(),
    size: z.number().int().nonnegative().openapi({ description: "Size in bytes." }),
    url: z.string().openapi({
      description: "Path that serves the file.",
      example: "/api/uploads/task-attachment/user-id/4f1c2d3e.pdf",
    }),
    uploaderName: z.string().nullable().openapi({
      description: "Null once the uploader's account is deleted.",
    }),
    uploaderImage: z.string().nullable(),
    createdAt: isoTimestamp,
  })
  .openapi("Attachment");

export const uploadAttachmentResponseSchema = z
  .object({ attachment: attachmentSchema })
  .openapi("UploadAttachmentResponse");

export const listAttachmentsResponseSchema = z
  .object({ attachments: z.array(attachmentSchema) })
  .openapi("ListAttachmentsResponse");

export const deleteAttachmentResponseSchema = z
  .object({
    ok: z.literal(true),
    deletedId: z.string().openapi({ description: "The attachment that was deleted." }),
  })
  .openapi("DeleteAttachmentResponse");

export const importTasksResponseSchema = z
  .object({
    created: z.number().int().nonnegative().openapi({
      description: "Number of tasks inserted by this request.",
    }),
    skipped: z.number().int().nonnegative().openapi({
      description:
        "Number of events skipped because their sourceUid already exists in this project (previously imported).",
    }),
    total: z.number().int().nonnegative().openapi({
      description: "Total events processed (created + skipped).",
    }),
  })
  .openapi("ImportTasksResponse");
