import { z } from "zod";

import { MY_TASKS_PERIOD_DAYS, type MyTasksPeriod } from "../constants/dashboard";
import { MAX_FILTER_IDS } from "../constants/limits";
import { TASK_PRIORITIES } from "../types/roles";

const csvSegments = z
  .string()
  .optional()
  .transform((v) =>
    v
      ? v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : []
  );

const csvIdList = csvSegments.pipe(z.array(z.string().min(1)).max(MAX_FILTER_IDS));

const csvPriorityList = csvSegments.pipe(z.array(z.enum(TASK_PRIORITIES)));

const csvLabelNameList = csvSegments.pipe(z.array(z.string().min(1).max(30)).max(50));

const isoDate = z.iso.date().optional();

const trueFlag = z
  .enum(["true"])
  .optional()
  .transform((v) => v === "true");

export const myTasksQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 50))
    .pipe(z.number().int().min(1).max(200)),
  cursor: z.string().optional(),
  period: z.enum(Object.keys(MY_TASKS_PERIOD_DAYS) as MyTasksPeriod[]).optional(),
  projectIds: csvIdList,
  taskGroupIds: csvIdList,
  priority: csvPriorityList,
  dueDateFrom: isoDate,
  dueDateTo: isoDate,
  noDueDate: trueFlag,
  labelNames: csvLabelNameList,
  noLabel: trueFlag,
});

export const upcomingTasksQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 50))
    .pipe(z.number().int().min(1).max(200)),
  cursor: z.string().optional(),
});

export const workspaceActivityQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((v) => (v ? parseInt(v, 10) : 15))
    .pipe(z.number().int().min(1).max(50)),
  cursor: z.string().optional(),
});

export type MyTasksQuery = z.infer<typeof myTasksQuerySchema>;
export type UpcomingTasksQuery = z.infer<typeof upcomingTasksQuerySchema>;
export type WorkspaceActivityQuery = z.infer<typeof workspaceActivityQuerySchema>;
