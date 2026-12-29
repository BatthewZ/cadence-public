import type { z } from "zod";

import type { createCommentSchema, updateCommentSchema } from "@/shared/schemas/comment";
import type {
  assignLabelSchema,
  createLabelSchema,
  updateLabelSchema,
} from "@/shared/schemas/label";
import type { reorderProjectSchema, updateProjectSchema } from "@/shared/schemas/project";
import type {
  createLabelResponseSchema,
  updateLabelResponseSchema,
} from "@/shared/schemas/responses/labels";
import type { updateProjectResponseSchema } from "@/shared/schemas/responses/projects";
import type {
  createTaskResponseSchema,
  updateTaskResponseSchema,
} from "@/shared/schemas/responses/tasks";
import type { workspaceDetailSchema } from "@/shared/schemas/responses/workspaces";
import type { createSavedViewSchema, updateSavedViewSchema } from "@/shared/schemas/saved-view";
import type { createSubtaskSchema, updateSubtaskSchema } from "@/shared/schemas/subtask";
import type { createTaskSchema, moveTaskSchema, updateTaskSchema } from "@/shared/schemas/task";
import type {
  createTaskGroupSchema,
  reorderTaskGroupSchema,
  updateTaskGroupSchema,
} from "@/shared/schemas/task-group";
import type { UnsplashCoverPayload } from "@/shared/schemas/unsplash";
import type { updateWorkspaceSchema } from "@/shared/schemas/workspace";
import type {
  Comment,
  SavedView,
  Subtask,
  TaskCompletionResponse,
  TaskGroup,
} from "@/shared/types/api";
import type { WriteMethod, WriteRequest } from "@/web/lib/offline/send-write";

type NoFields = Record<string, never>;

export interface Endpoints {
  "POST /api/projects/:projectId/tasks": {
    body: z.input<typeof createTaskSchema>;
    reply: z.infer<typeof createTaskResponseSchema>;
  };
  "PATCH /api/tasks/:taskId": {
    body: z.input<typeof updateTaskSchema>;
    reply: z.infer<typeof updateTaskResponseSchema>;
  };
  "DELETE /api/tasks/:taskId": { body: undefined; reply: unknown };
  "PATCH /api/tasks/:taskId/move": {
    body: z.input<typeof moveTaskSchema>;
    reply: TaskCompletionResponse;
  };
  "POST /api/tasks/:taskId/complete": { body: NoFields; reply: TaskCompletionResponse };
  "POST /api/tasks/:taskId/uncomplete": { body: NoFields; reply: TaskCompletionResponse };
  "POST /api/tasks/:taskId/labels": { body: z.input<typeof assignLabelSchema>; reply: unknown };
  "DELETE /api/tasks/:taskId/labels/:labelId": { body: undefined; reply: unknown };
  "PUT /api/tasks/:taskId/cover/unsplash": {
    body: UnsplashCoverPayload;
    reply: { coverUnsplash: UnsplashCoverPayload };
  };
  "DELETE /api/tasks/:taskId/cover": { body: undefined; reply: unknown };

  "POST /api/tasks/:taskId/subtasks": {
    body: z.input<typeof createSubtaskSchema>;
    reply: { subtask: Subtask };
  };
  "PATCH /api/subtasks/:subtaskId": {
    body: z.input<typeof updateSubtaskSchema>;
    reply: { subtask: Subtask };
  };
  "DELETE /api/subtasks/:subtaskId": { body: undefined; reply: unknown };

  "POST /api/tasks/:taskId/comments": {
    body: z.input<typeof createCommentSchema>;
    reply: { comment: Comment };
  };
  "PATCH /api/comments/:commentId": {
    body: z.input<typeof updateCommentSchema>;
    reply: { comment: Comment };
  };
  "DELETE /api/comments/:commentId": { body: undefined; reply: unknown };

  "POST /api/projects/:projectId/labels": {
    body: z.input<typeof createLabelSchema>;
    reply: z.infer<typeof createLabelResponseSchema>;
  };
  "PATCH /api/projects/:projectId/labels/:labelId": {
    body: z.input<typeof updateLabelSchema>;
    reply: z.infer<typeof updateLabelResponseSchema>;
  };
  "DELETE /api/projects/:projectId/labels/:labelId": { body: undefined; reply: unknown };

  "POST /api/projects/:projectId/views": {
    body: z.input<typeof createSavedViewSchema>;
    reply: { view: SavedView };
  };
  "PATCH /api/projects/:projectId/views/:viewId": {
    body: z.input<typeof updateSavedViewSchema>;
    reply: { view: SavedView };
  };
  "DELETE /api/projects/:projectId/views/:viewId": { body: undefined; reply: unknown };

  "PATCH /api/projects/:projectId": {
    body: z.input<typeof updateProjectSchema>;
    reply: z.infer<typeof updateProjectResponseSchema>;
  };
  "PATCH /api/projects/:projectId/reorder": {
    body: z.input<typeof reorderProjectSchema>;
    reply: z.infer<typeof updateProjectResponseSchema>;
  };

  "POST /api/projects/:projectId/task-groups": {
    body: z.input<typeof createTaskGroupSchema>;
    reply: { taskGroup: TaskGroup };
  };
  "PATCH /api/task-groups/:taskGroupId": {
    body: z.input<typeof updateTaskGroupSchema>;
    reply: { taskGroup: TaskGroup };
  };
  "PATCH /api/task-groups/:taskGroupId/reorder": {
    body: z.input<typeof reorderTaskGroupSchema>;
    reply: { taskGroup: TaskGroup };
  };
  "DELETE /api/task-groups/:taskGroupId?targetGroupId=:targetGroupId": {
    body: undefined;
    reply: unknown;
  };

  "PATCH /api/workspaces/:workspaceId": {
    body: z.input<typeof updateWorkspaceSchema>;
    reply: { workspace: Omit<z.infer<typeof workspaceDetailSchema>, "memberCount" | "role"> };
  };
}

export type Endpoint = keyof Endpoints;
export type BodyOf<E extends Endpoint> = Endpoints[E]["body"];
export type ReplyOf<E extends Endpoint> = Endpoints[E]["reply"];

type ParamName<Path> = Path extends `${infer Main}?${infer Query}`
  ? ParamName<Main> | ParamName<Query>
  : Path extends `${string}:${infer Rest}`
    ? Rest extends `${infer Name}/${infer Tail}`
      ? Name | ParamName<`/${Tail}`>
      : Rest
    : never;

declare const replyType: unique symbol;

export type TypedRequest<Reply> = WriteRequest & { readonly [replyType]: Reply };

export function request<E extends Endpoint>(
  endpoint: E,
  params: Record<ParamName<E>, string>,
  body: BodyOf<E>,
  label: string
): TypedRequest<ReplyOf<E>> {
  const [method, pattern] = endpoint.split(" ");
  const path = pattern.replace(/:(\w+)/g, (_, name: string) =>
    encodeURIComponent((params as Record<string, string>)[name])
  );
  const built: WriteRequest = { method: method as WriteMethod, path, body, label };
  return built as TypedRequest<ReplyOf<E>>;
}
