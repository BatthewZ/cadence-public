import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_TASK,
} from "../../../shared/schemas/attachment";
import {
  createCommentSchema,
  listCommentsQuerySchema,
  updateCommentSchema,
} from "../../../shared/schemas/comment";
import { assignLabelSchema, MAX_LABELS_PER_TASK } from "../../../shared/schemas/label";
import {
  applyUnsplashCoverResponseSchema,
  unsplashPhotoSchema,
  uploadCoverResponseSchema,
} from "../../../shared/schemas/responses/covers";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  commentResponseSchema,
  completeTaskResponseSchema,
  createTaskResponseSchema,
  deleteAttachmentResponseSchema,
  descriptionConflictResponseSchema,
  duplicateTaskResponseSchema,
  getTaskResponseSchema,
  importTasksResponseSchema,
  listAttachmentsResponseSchema,
  listCommentsResponseSchema,
  listTaskActivityResponseSchema,
  listTasksResponseSchema,
  moveTaskResponseSchema,
  subtaskResponseSchema,
  uncompleteTaskResponseSchema,
  updateTaskResponseSchema,
  uploadAttachmentResponseSchema,
} from "../../../shared/schemas/responses/tasks";
import { createSubtaskSchema, updateSubtaskSchema } from "../../../shared/schemas/subtask";
import {
  createTaskSchema,
  importTasksSchema,
  listActivityQuerySchema,
  moveTaskSchema,
  updateTaskSchema,
} from "../../../shared/schemas/task";
import { ALLOWED_IMAGE_TYPES, MAX_UPLOAD_SIZE } from "../../../shared/schemas/upload";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireReadScopeForResource,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  EDITORS,
  jsonBody,
  jsonResponse,
  pathParams,
  rateLimited,
  READERS,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import { fileUploadBody } from "../uploads/file-upload-body";
import { deleteAttachment, listAttachments, uploadAttachment } from "./attachments.handlers";
import { assignLabel, unassignLabel } from "./labels.handlers";
import {
  applyTaskUnsplashCover,
  completeTask,
  createComment,
  createSubtask,
  createTask,
  deleteComment,
  deleteSubtask,
  deleteTask,
  deleteTaskCover,
  duplicateTask,
  getTask,
  getTaskActivity,
  importTasks,
  listComments,
  listTasks,
  moveTask,
  uncompleteTask,
  updateComment,
  updateSubtask,
  updateTask,
  uploadTaskCover,
} from "./tasks.handlers";

const listTasksQuerySchema = z.object({
  taskGroupId: z
    .string()
    .optional()
    .openapi({
      param: { name: "taskGroupId", in: "query" },
      description: "Only tasks in this task group",
    }),
  assigneeId: z
    .string()
    .optional()
    .openapi({
      param: { name: "assigneeId", in: "query" },
      description: "Only tasks assigned to this user",
    }),
  completed: z
    .enum(["true", "false"])
    .optional()
    .openapi({
      param: { name: "completed", in: "query" },
      description: "Only completed tasks, or only open ones",
    }),
  priority: z
    .string()
    .optional()
    .openapi({
      param: { name: "priority", in: "query" },
      description:
        "Only tasks with this priority: `urgent`, `high`, `medium`, `low` or `none`. Any other value matches no task.",
    }),
  labelId: z
    .string()
    .optional()
    .openapi({
      param: { name: "labelId", in: "query" },
      description: "Comma-separated label IDs. A task matches if it has any of them.",
    }),
  include: z
    .enum(["subtasks"])
    .optional()
    .openapi({
      param: { name: "include", in: "query" },
      description: "`subtasks` adds each task's subtasks, in order.",
    }),
});

const DELETE_SCOPE = "**Token scope:** `task:delete`, which `write:*` doesn't include.";

const TAKEN_POSITION =
  "`position` is a fractional index that sorts between the new neighbours. If another row already holds it, this one lands right after that row. Use the `position` in the reply, not the one you sent.";

const forbidden = refusal(
  "The caller has no access to the project or a role below the one required, or the token lacks the scope or the project"
);

const taskNotFound = refusal("Task not found");

const subtaskNotFound = refusal("Subtask not found");

const commentNotFound = refusal("Comment not found");

const idTaken = refusal("The client-supplied `id` is already taken (`code: id_conflict`)");

const storageNotConfigured = refusal("File storage is not configured on this server");

const listTasksRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/tasks",
  tags: ["Tasks"],
  summary: "List a project's tasks",
  description: `Returns every matching task in the project, ordered by position, with its labels and its subtask, comment and attachment counts. The list isn't paginated. Filters combine: a task must match all of them.

${READERS} **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project")],
  request: { params: pathParams("projectId"), query: listTasksQuerySchema },
  responses: {
    200: jsonResponse(listTasksResponseSchema, "The matching tasks"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: refusal("Project not found"),
  },
});

const getTaskRoute = createRoute({
  method: "get",
  path: "/tasks/{taskId}",
  tags: ["Tasks"],
  summary: "Get a task",
  description: `Returns one task with its subtasks, its labels and the number of comments. \`GET /tasks/{taskId}/comments\` returns the comments themselves.

${READERS} **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(getTaskResponseSchema, "The task"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const createTaskRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/tasks",
  tags: ["Tasks"],
  summary: "Create a task",
  description: `Creates a task at the end of a task group in the project.

- \`id\`: an optional client-generated UUID that becomes the task's id.
- \`assigneeId\`: someone who can open the project, meaning a project member or a workspace owner or admin. If you leave it out and the project assigns new tasks to their creator, the task is assigned to the caller. Send \`null\` to create it unassigned.
- \`startDate\` and \`dueDate\`: \`YYYY-MM-DD\` or an ISO 8601 date and time. Either can be set alone. If both are set, the start can't be after the due date. A date that doesn't exist, such as \`2030-02-30\`, is refused.
- \`cost\`: in cents.
- \`recurrenceRule\`: makes the task repeat. With no start or due date, the due date becomes today.

A task created in a completion group is completed at once. Someone else you assign the task to is notified.

**Webhook event:** \`task.created\`.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("project", "admin", "member")],
  request: { params: pathParams("projectId"), body: jsonBody(createTaskSchema) },
  responses: {
    201: jsonResponse(createTaskResponseSchema, "Task created"),
    400: badRequest("Validation failed, or the assignee can't open this project"),
    401: unauthorized,
    403: forbidden,
    404: refusal("Project not found, or `taskGroupId` isn't a group in it"),
    409: idTaken,
  },
});

const importTasksRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/tasks/import",
  tags: ["Tasks"],
  summary: "Import tasks from a calendar",
  description: `Creates up to 500 tasks in one request from calendar events you have already parsed. The server takes JSON, not an .ics file. Tasks are added to the end of the task group in the order you send them, unassigned.

- \`sourceUid\`: the event's iCalendar \`UID\`. Each one is imported once per project, so sending the same calendar again skips the events that are already there. An event without one is created again every time.
- \`startDate\` and \`dueDate\`: as for creating a task.

Either every new event is created or none is. Events imported into a completion group are completed at once.

**Webhook event:** none, so that a large import doesn't send hundreds of deliveries.

${EDITORS} **Token scope:** \`task:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("project", "admin", "member"),
    rateLimit({ max: 10, windowSeconds: 60, prefix: "task-import", keyFn: defaultRateLimitKey }),
  ],
  request: { params: pathParams("projectId"), body: jsonBody(importTasksSchema) },
  responses: {
    201: jsonResponse(importTasksResponseSchema, "How many events were created and skipped"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: refusal("Project not found, or `taskGroupId` isn't a group in it"),
    429: rateLimited,
  },
});

const updateTaskRoute = createRoute({
  method: "patch",
  path: "/tasks/{taskId}",
  tags: ["Tasks"],
  summary: "Update a task",
  description: `Changes the fields you send and keeps the rest. Unknown fields are ignored. Other endpoints complete, reopen and move a task and set its cover image.

- \`assigneeId\`: someone who can open the project, or \`null\` to unassign. Sending the current assignee again is always accepted.
- \`startDate\` and \`dueDate\`: as for creating a task. A date you send is also checked against the stored value of the other one.
- \`cost\`: in cents.
- \`coverImagePosition\`: the vertical position of the cover image, 0 to 100.
- \`recurrenceRule\`: makes the task repeat, or \`null\` to stop it. The rule you send replaces the old one completely.
- \`descriptionBase\`: the description your edit started from. When you send it with \`description\`, nothing is changed unless the stored description still equals it; \`null\` and an empty string count as equal. Without \`description\` it is ignored.

A new assignee is notified, unless they made the change.

**Webhook events:** \`task.updated\`, plus \`task.assigned\` for a new assignee and \`task.unassigned\` for a removed one. Replacing one assignee with another sends both.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId"), body: jsonBody(updateTaskSchema) },
  responses: {
    200: jsonResponse(updateTaskResponseSchema, "Task updated"),
    400: badRequest(
      "Validation failed, the start date would be after the due date, or the assignee can't open this project"
    ),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    409: jsonResponse(
      descriptionConflictResponseSchema,
      "The stored description no longer equals `descriptionBase`. Nothing was changed. `task` is the task as it is now, to merge with and send again."
    ),
  },
});

const deleteTaskRoute = createRoute({
  method: "delete",
  path: "/tasks/{taskId}",
  tags: ["Tasks"],
  summary: "Delete a task",
  description: `Deletes the task with its subtasks and comments.

**Webhook event:** \`task.deleted\`.

${EDITORS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Task deleted"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const moveTaskRoute = createRoute({
  method: "patch",
  path: "/tasks/{taskId}/move",
  tags: ["Tasks"],
  summary: "Move a task",
  description: `Moves the task to a position in a task group of the same project, which can be the group it is in.

${TAKEN_POSITION}

Moving an open task to a completion group completes it, and moving a completed task to any other group reopens it. That has the same effects as completing or reopening it directly, including the next occurrence of a recurring task. Moving within a group changes neither.

**Webhook events:** \`task.moved\` if the group changed. Completing and reopening add the events of those endpoints.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId"), body: jsonBody(moveTaskSchema) },
  responses: {
    200: jsonResponse(moveTaskResponseSchema, "Task moved"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: refusal("Task not found, or `taskGroupId` isn't a group in its project"),
  },
});

const duplicateTaskRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/duplicate",
  tags: ["Tasks"],
  summary: "Duplicate a task",
  description: `Creates an open copy at the end of the same task group, with \` (copy)\` added to the title. No request body is needed.

The copy keeps the description, assignee, priority, dates, cost, icon, recurrence, labels and subtasks. Its subtasks start out open, and its recurrence is a new series. Comments, attachments and the cover image aren't copied. An assignee who can no longer open the project is left out; any other assignee is notified, unless they made the copy.

**Webhook event:** \`task.created\`.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId") },
  responses: {
    201: jsonResponse(duplicateTaskResponseSchema, "The copy"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const completeTaskRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/complete",
  tags: ["Tasks"],
  summary: "Complete a task",
  description: `Completes the task and moves it to the start of the project's first completion group, if there is one. An assignee other than the caller is notified, and so is the assignee of a next occurrence. A task that is already completed is returned as it is.

Completing a recurring task creates its next occurrence, in the group the task was in, unless one exists already or the rule has ended. The next occurrence:

- copies the title, description, assignee, priority, cost, icon, labels and subtasks, with the subtasks open. An assignee who can no longer open the project is left out.
- is due on the rule's next date after the due date or today, whichever is later. A monthly rule always moves to a later month: for a task due on 5 January, monthly on the 15th gives 15 February. A start date keeps its distance from the due date.
- repeats from the start date if the task has no due date, and then has no due date itself. If the task has neither, the next one gets a due date counted from today.

**Webhook events:** \`task.completed\`, \`task.moved\` if the group changed, and \`task.created\` for a next occurrence.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(completeTaskResponseSchema, "The completed task"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const uncompleteTaskRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/uncomplete",
  tags: ["Tasks"],
  summary: "Reopen a task",
  description: `Reopens a completed task. If it is in a completion group, it moves to the start of the project's first other group. A task that is already open is returned as it is.

Reopening a recurring task deletes the next occurrence that completing it created, if nobody has completed or changed that one. A changed one stays, and completing the task again doesn't create another.

**Webhook events:** \`task.uncompleted\`, \`task.moved\` if the group changed, and \`task.deleted\` for a deleted next occurrence.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(uncompleteTaskResponseSchema, "The open task"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const getTaskActivityRoute = createRoute({
  method: "get",
  path: "/tasks/{taskId}/activity",
  tags: ["Activity"],
  summary: "List a task's activity",
  description: `Returns what happened to the task, newest first, one page at a time.

${READERS} **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task")],
  request: {
    params: pathParams("taskId"),
    query: listActivityQuerySchema.extend({
      limit: listActivityQuerySchema.shape.limit.describe(
        "Entries per page, 1 to 100. The default is 5."
      ),
      cursor: listActivityQuerySchema.shape.cursor.describe("`nextCursor` from the previous page"),
    }),
  },
  responses: {
    200: jsonResponse(listTaskActivityResponseSchema, "A page of activity"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const uploadTaskCoverRoute = createRoute({
  method: "put",
  path: "/tasks/{taskId}/cover",
  tags: ["Tasks"],
  summary: "Upload a task's cover image",
  description: `Stores an image and makes it the task's cover, in place of an uploaded or Unsplash cover. The previous image is deleted once the new one is saved; if saving fails, the previous one stays.

${EDITORS} **Token scope:** \`task:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("task", "admin", "member"),
    rateLimit({
      max: 10,
      windowSeconds: 60,
      prefix: "task-cover-upload",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: {
    params: pathParams("taskId"),
    body: fileUploadBody({ types: ALLOWED_IMAGE_TYPES, maxBytes: MAX_UPLOAD_SIZE }),
  },
  responses: {
    200: jsonResponse(uploadCoverResponseSchema, "Cover replaced"),
    400: refusal("No `file`, a type that isn't accepted, or a file that is too large"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    429: rateLimited,
    500: refusal("The image couldn't be saved. The previous cover is unchanged."),
    503: storageNotConfigured,
  },
});

const applyTaskUnsplashCoverRoute = createRoute({
  method: "put",
  path: "/tasks/{taskId}/cover/unsplash",
  tags: ["Tasks"],
  summary: "Use an Unsplash photo as a task's cover",
  description: `Makes an Unsplash photo the task's cover, in place of an uploaded or Unsplash cover. Send one of the \`results\` of \`GET /unsplash/search\` or \`GET /unsplash/curated\` as it is. The server reports the download to Unsplash, as its terms require.

${EDITORS} **Token scope:** \`task:write\`. **Rate limit:** 10 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("task", "admin", "member"),
    rateLimit({
      max: 10,
      windowSeconds: 60,
      prefix: "task-cover-unsplash",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: { params: pathParams("taskId"), body: jsonBody(unsplashPhotoSchema) },
  responses: {
    200: jsonResponse(applyUnsplashCoverResponseSchema, "Cover replaced"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    429: rateLimited,
    500: refusal("The cover couldn't be saved. The previous cover is unchanged."),
    503: refusal(
      "Unsplash is not configured on this server, or the task has an uploaded cover to delete and file storage is not configured"
    ),
  },
});

const deleteTaskCoverRoute = createRoute({
  method: "delete",
  path: "/tasks/{taskId}/cover",
  tags: ["Tasks"],
  summary: "Remove a task's cover image",
  description: `Removes the uploaded or Unsplash cover. The reply is the same if there was none.

${EDITORS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(okResponseSchema, "The task has no cover"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    503: refusal("The task has an uploaded cover to delete, and file storage is not configured"),
  },
});

const createSubtaskRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/subtasks",
  tags: ["Subtasks"],
  summary: "Create a subtask",
  description: `Adds an open subtask at the end of the task's list. An optional client-generated \`id\` (UUID) becomes the subtask's id.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId"), body: jsonBody(createSubtaskSchema) },
  responses: {
    201: jsonResponse(subtaskResponseSchema, "Subtask created"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    409: idTaken,
  },
});

const updateSubtaskRoute = createRoute({
  method: "patch",
  path: "/subtasks/{subtaskId}",
  tags: ["Subtasks"],
  summary: "Update a subtask",
  description: `Changes the title, completes or reopens the subtask, or moves it in the list. Fields you leave out keep their value.

${TAKEN_POSITION}

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("subtask", "admin", "member")],
  request: { params: pathParams("subtaskId"), body: jsonBody(updateSubtaskSchema) },
  responses: {
    200: jsonResponse(subtaskResponseSchema, "Subtask updated"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: subtaskNotFound,
  },
});

const deleteSubtaskRoute = createRoute({
  method: "delete",
  path: "/subtasks/{subtaskId}",
  tags: ["Subtasks"],
  summary: "Delete a subtask",
  description: `Deletes one subtask.

${EDITORS} ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("subtask", "admin", "member")],
  request: { params: pathParams("subtaskId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Subtask deleted"),
    401: unauthorized,
    403: forbidden,
    404: subtaskNotFound,
  },
});

const listCommentsRoute = createRoute({
  method: "get",
  path: "/tasks/{taskId}/comments",
  tags: ["Comments"],
  summary: "List a task's comments",
  description: `Returns the task's comments, oldest first, one page at a time. A comment whose author's account is deleted has \`Unknown\` as \`authorName\`.

${READERS} **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task")],
  request: {
    params: pathParams("taskId"),
    query: listCommentsQuerySchema.extend({
      limit: listCommentsQuerySchema.shape.limit.describe(
        "Comments per page, 1 to 100. The default is 20."
      ),
      cursor: listCommentsQuerySchema.shape.cursor.describe("`nextCursor` from the previous page"),
    }),
  },
  responses: {
    200: jsonResponse(listCommentsResponseSchema, "A page of comments"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const createCommentRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/comments",
  tags: ["Comments"],
  summary: "Comment on a task",
  description: `Adds a comment by the caller. An optional client-generated \`id\` (UUID) becomes the comment's id.

To notify a project member, mention them in \`body\` as \`@Name\` or \`@"Full Name"\`.

**Webhook event:** \`task.comment_created\`.

${EDITORS} **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId"), body: jsonBody(createCommentSchema) },
  responses: {
    201: jsonResponse(commentResponseSchema, "Comment added"),
    400: validationFailed,
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    409: idTaken,
  },
});

const updateCommentRoute = createRoute({
  method: "patch",
  path: "/comments/{commentId}",
  tags: ["Comments"],
  summary: "Edit a comment",
  description: `Replaces the text of a comment.

**Who:** only its author, in any project role, while they still have access to the project. **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("comment")],
  request: { params: pathParams("commentId"), body: jsonBody(updateCommentSchema) },
  responses: {
    200: jsonResponse(commentResponseSchema, "Comment updated"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "Someone else wrote the comment, the caller has no access to the project, or the token lacks the scope or the project"
    ),
    404: commentNotFound,
  },
});

const deleteCommentRoute = createRoute({
  method: "delete",
  path: "/comments/{commentId}",
  tags: ["Comments"],
  summary: "Delete a comment",
  description: `Deletes one comment.

**Who:** its author, in any project role, while they still have access to the project. Project admins, and workspace owners and admins, can delete anyone's. ${DELETE_SCOPE}`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("comment")],
  request: { params: pathParams("commentId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Comment deleted"),
    401: unauthorized,
    403: refusal(
      "The caller is neither the author nor a project admin, has no access to the project, or the token lacks the scope or the project"
    ),
    404: commentNotFound,
  },
});

const listAttachmentsRoute = createRoute({
  method: "get",
  path: "/tasks/{taskId}/attachments",
  tags: ["Attachments"],
  summary: "List a task's attachments",
  description: `Returns every file attached to the task, oldest first. Download a file from its \`url\`.

${READERS} **Token scope:** \`attachment:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task")],
  request: { params: pathParams("taskId") },
  responses: {
    200: jsonResponse(listAttachmentsResponseSchema, "The task's attachments"),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
  },
});

const uploadAttachmentRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/attachments",
  tags: ["Attachments"],
  summary: "Attach a file to a task",
  description: `Stores a file and attaches it to the task. A task holds at most ${MAX_ATTACHMENTS_PER_TASK} attachments. The \`mimeType\` in the reply comes from the file's content, so it can differ from the type you sent.

${EDITORS} **Token scope:** \`attachment:write\`. **Rate limit:** 20 requests per minute.`,
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireAccess("task", "admin", "member"),
    rateLimit({
      max: 20,
      windowSeconds: 60,
      prefix: "task-attachment-upload",
      keyFn: defaultRateLimitKey,
    }),
  ],
  request: {
    params: pathParams("taskId"),
    body: fileUploadBody({ types: ALLOWED_ATTACHMENT_TYPES, maxBytes: MAX_ATTACHMENT_SIZE }),
  },
  responses: {
    201: jsonResponse(uploadAttachmentResponseSchema, "File attached"),
    400: refusal(
      "No `file`, a type that isn't accepted, a file that is too large, content that doesn't match its declared type, or a task that is already full"
    ),
    401: unauthorized,
    403: forbidden,
    404: taskNotFound,
    429: rateLimited,
    500: refusal("The file couldn't be saved. Nothing was attached."),
    503: storageNotConfigured,
  },
});

const deleteAttachmentRoute = createRoute({
  method: "delete",
  path: "/tasks/{taskId}/attachments/{attachmentId}",
  tags: ["Attachments"],
  summary: "Delete an attachment",
  description: `Removes the attachment from the task and deletes its file.

${EDITORS} A viewer can delete only what they uploaded. **Token scope:** \`attachment:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task")],
  request: { params: pathParams("taskId", "attachmentId") },
  responses: {
    200: jsonResponse(deleteAttachmentResponseSchema, "Attachment deleted"),
    401: unauthorized,
    403: refusal(
      "The caller is a viewer who didn't upload the file or has no access to the project, or the token lacks the scope or the project"
    ),
    404: refusal("Task not found, or the attachment isn't on this task"),
    503: storageNotConfigured,
  },
});

const assignLabelRoute = createRoute({
  method: "post",
  path: "/tasks/{taskId}/labels",
  tags: ["Labels"],
  summary: "Add a label to a task",
  description: `Adds one of the project's labels to the task. A task holds at most ${MAX_LABELS_PER_TASK} labels.

**Webhook event:** \`task.label_added\`, unless the task already had the label.

${EDITORS} **Token scope:** \`label:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId"), body: jsonBody(assignLabelSchema) },
  responses: {
    200: jsonResponse(okResponseSchema, "The task already had the label"),
    201: jsonResponse(okResponseSchema, "Label added"),
    400: badRequest(
      "Validation failed, the label belongs to another project, or the task has no room for another label"
    ),
    401: unauthorized,
    403: forbidden,
    404: refusal("Task or label not found"),
  },
});

const unassignLabelRoute = createRoute({
  method: "delete",
  path: "/tasks/{taskId}/labels/{labelId}",
  tags: ["Labels"],
  summary: "Remove a label from a task",
  description: `Takes the label off the task. The project keeps the label.

**Webhook event:** \`task.label_removed\`.

${EDITORS} **Token scope:** \`label:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth, requireAccess("task", "admin", "member")],
  request: { params: pathParams("taskId", "labelId") },
  responses: {
    200: jsonResponse(okResponseSchema, "Label removed"),
    401: unauthorized,
    403: forbidden,
    404: refusal("Task not found, or it doesn't have the label"),
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const taskReadScope = requireReadScopeForResource("task");
const taskWriteScope = requireWriteScopeForResource({ resource: "task", allowDelete: true });
const labelWriteScope = requireWriteScopeForResource({ resource: "label" });
const attachmentReadScope = requireReadScopeForResource("attachment");
const attachmentWriteScope = requireWriteScopeForResource({ resource: "attachment" });

app.use("/projects/:projectId/tasks", taskReadScope, taskWriteScope);
app.use("/projects/:projectId/tasks/import", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/move", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/duplicate", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/complete", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/uncomplete", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/activity", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/cover", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/cover/unsplash", taskReadScope, taskWriteScope);

app.use("/tasks/:taskId/subtasks", taskReadScope, taskWriteScope);
app.use("/subtasks/:subtaskId", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId/comments", taskReadScope, taskWriteScope);
app.use("/comments/:commentId", taskReadScope, taskWriteScope);

app.use("/tasks/:taskId/attachments", attachmentReadScope, attachmentWriteScope);
app.use("/tasks/:taskId/attachments/:attachmentId", attachmentReadScope, attachmentWriteScope);

app.use("/tasks/:taskId/labels", labelWriteScope);
app.use("/tasks/:taskId/labels/:labelId", labelWriteScope);

registerRoute(app, listTasksRoute, listTasks);
registerRoute(app, getTaskRoute, getTask);
registerRoute(app, createTaskRoute, createTask);
registerRoute(app, importTasksRoute, importTasks);
registerRoute(app, updateTaskRoute, updateTask);
registerRoute(app, deleteTaskRoute, deleteTask);
registerRoute(app, moveTaskRoute, moveTask);
registerRoute(app, duplicateTaskRoute, duplicateTask);
registerRoute(app, completeTaskRoute, completeTask);
registerRoute(app, uncompleteTaskRoute, uncompleteTask);
registerRoute(app, getTaskActivityRoute, getTaskActivity);
registerRoute(app, uploadTaskCoverRoute, uploadTaskCover);
registerRoute(app, applyTaskUnsplashCoverRoute, applyTaskUnsplashCover);
registerRoute(app, deleteTaskCoverRoute, deleteTaskCover);
registerRoute(app, createSubtaskRoute, createSubtask);
registerRoute(app, updateSubtaskRoute, updateSubtask);
registerRoute(app, deleteSubtaskRoute, deleteSubtask);
registerRoute(app, listCommentsRoute, listComments);
registerRoute(app, createCommentRoute, createComment);
registerRoute(app, updateCommentRoute, updateComment);
registerRoute(app, deleteCommentRoute, deleteComment);
registerRoute(app, listAttachmentsRoute, listAttachments);
registerRoute(app, uploadAttachmentRoute, uploadAttachment);
registerRoute(app, deleteAttachmentRoute, deleteAttachment);
registerRoute(app, assignLabelRoute, assignLabel);
registerRoute(app, unassignLabelRoute, unassignLabel);

export default app;
