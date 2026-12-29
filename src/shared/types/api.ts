import type { z } from "zod";

import type { labelSchema, labelWithCountSchema } from "../schemas/responses/labels";
import type { projectMemberSchema } from "../schemas/responses/projects";
import type { savedViewResponseSchema } from "../schemas/responses/saved-views";
import type { taskGroupSchema } from "../schemas/responses/task-groups";
import type {
  commentSchema,
  subtaskSchema,
  taskCompletionResponseSchema,
  taskDetailSchema,
  taskListItemSchema,
  taskSchema,
} from "../schemas/responses/tasks";

type TaskRow = z.infer<typeof taskSchema>;
type TaskListItem = z.infer<typeof taskListItemSchema>;

export type Task = TaskRow & Partial<Omit<TaskListItem, keyof TaskRow>>;
export type TaskDetail = z.infer<typeof taskDetailSchema>;
export type Subtask = z.infer<typeof subtaskSchema>;
export type Comment = z.infer<typeof commentSchema>;
export type Label = z.infer<typeof labelSchema>;
export type LabelWithCount = z.infer<typeof labelWithCountSchema>;
export type TaskGroup = z.infer<typeof taskGroupSchema>;
export type ProjectMember = z.infer<typeof projectMemberSchema>;
export type SavedView = z.infer<typeof savedViewResponseSchema>["view"];
export type TaskCompletionResponse = z.infer<typeof taskCompletionResponseSchema>;
