import { z } from "zod";

import { MAX_TEXT_LENGTH, MAX_TITLE_LENGTH } from "../constants/limits";
import { RECURRENCE_FREQUENCIES } from "../types/recurrence";
import { TASK_PRIORITIES } from "../types/roles";
import { clientIdSchema } from "./client-id";

const EARLIEST_TASK_DATE = Date.parse("0001-01-01T00:00:00.000Z");
const LATEST_TASK_DATE = Date.parse("9999-12-31T23:59:59.999Z");

export function hasFourDigitUtcYear(value: string): boolean {
  const instant = Date.parse(value);
  return instant >= EARLIEST_TASK_DATE && instant <= LATEST_TASK_DATE;
}

const taskDateSchema = (field: "Start date" | "Due date") => {
  const message = `${field} must be a valid calendar date (YYYY-MM-DD) or ISO 8601 datetime`;
  return z
    .union([z.iso.date(), z.iso.datetime({ offset: true, local: true })], message)
    .refine(hasFourDigitUtcYear, message);
};

export const DATE_RANGE_ERROR = {
  startAfterDue: "Start date must be on or before the due date",
} as const;

export function dateRangeError(
  startDate: string | null | undefined,
  dueDate: string | null | undefined
): string | null {
  if (startDate && dueDate && startDate.slice(0, 10) > dueDate.slice(0, 10)) {
    return DATE_RANGE_ERROR.startAfterDue;
  }
  return null;
}

function validateDateRange(
  startDate: string | null | undefined,
  dueDate: string | null | undefined,
  ctx: z.RefinementCtx
): void {
  const message = dateRangeError(startDate, dueDate);
  if (message) {
    ctx.addIssue({ code: "custom", path: ["startDate"], message });
  }
}

export const recurrenceRuleSchema = z.object({
  frequency: z.enum(RECURRENCE_FREQUENCIES),
  interval: z
    .number()
    .int()
    .min(1)
    .max(365)
    .meta({ description: "Repeat every this many days, weeks, months or years", example: 1 }),
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .optional()
    .describe("For `weekly`: the days it falls on, 0 for Sunday to 6 for Saturday"),
  dayOfMonth: z
    .number()
    .int()
    .min(1)
    .max(31)
    .optional()
    .describe("For `monthly`: the day of the month, or its last day if the month is shorter"),
  nthWeekday: z
    .object({
      n: z.number().int().min(1).max(5),
      day: z.number().int().min(0).max(6),
    })
    .optional()
    .describe(
      "For `monthly`, instead of `dayOfMonth`: the `n`th `day` of the month, such as `n` 2 and `day` 2 for the second Tuesday. If there is no fifth one, the last."
    ),
  // Not z.string(): a series with an unreadable end never ends.
  endDate: z.iso.date().optional().describe("The last occurrence falls before this day"),
});

export const createTaskSchema = z
  .object({
    id: clientIdSchema,
    title: z.string().min(1, "Title is required").max(MAX_TITLE_LENGTH),
    description: z.string().max(MAX_TEXT_LENGTH).optional(),
    taskGroupId: z.uuid(),
    assigneeId: z.string().min(1).optional().nullable(),
    priority: z.enum(TASK_PRIORITIES).optional().default("none"),
    startDate: taskDateSchema("Start date").optional().nullable(),
    dueDate: taskDateSchema("Due date").optional().nullable(),
    cost: z.number().int().min(0).nullable().optional(),
    icon: z.string().max(50).optional().nullable(),
    recurrenceRule: recurrenceRuleSchema.nullable().optional(),
  })
  .superRefine((data, ctx) => validateDateRange(data.startDate, data.dueDate, ctx));

export const updateTaskSchema = z
  .object({
    title: z.string().min(1, "Title is required").max(MAX_TITLE_LENGTH).optional(),
    description: z.string().max(MAX_TEXT_LENGTH).optional().nullable(),
    assigneeId: z.string().min(1).optional().nullable(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    startDate: taskDateSchema("Start date").optional().nullable(),
    dueDate: taskDateSchema("Due date").optional().nullable(),
    cost: z.number().int().min(0).nullable().optional(),
    icon: z.string().max(50).optional().nullable(),
    coverImagePosition: z.number().int().min(0).max(100).optional().nullable(),
    recurrenceRule: recurrenceRuleSchema.nullable().optional(),
    descriptionBase: z.string().max(MAX_TEXT_LENGTH).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.startDate === undefined || data.dueDate === undefined) return;
    validateDateRange(data.startDate, data.dueDate, ctx);
  });

const importTaskItemSchema = z
  .object({
    title: z.string().min(1, "Title is required").max(MAX_TITLE_LENGTH),
    description: z.string().max(MAX_TEXT_LENGTH).optional(),
    startDate: taskDateSchema("Start date").optional().nullable(),
    dueDate: taskDateSchema("Due date").optional().nullable(),
    sourceUid: z.string().min(1).max(512).optional(),
  })
  .superRefine((data, ctx) => validateDateRange(data.startDate, data.dueDate, ctx));

export const importTasksSchema = z.object({
  taskGroupId: z.uuid(),
  tasks: z
    .array(importTaskItemSchema)
    .min(1, "At least one task is required")
    .max(500, "Cannot import more than 500 tasks per request"),
});

export const moveTaskSchema = z.object({
  taskGroupId: z.uuid(),
  position: z.string().min(1, "Position is required"),
});

export const listActivityQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 5))
    .pipe(z.number().int().min(1).max(100)),
  cursor: z.string().optional(),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type ImportTasksInput = z.infer<typeof importTasksSchema>;
export type ImportTaskItem = z.infer<typeof importTaskItemSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;
export type ListActivityQuery = z.infer<typeof listActivityQuerySchema>;
export type RecurrenceRuleInput = z.infer<typeof recurrenceRuleSchema>;
