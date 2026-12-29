import { MAX_TEXT_LENGTH, MAX_TITLE_LENGTH } from "@/shared/constants/limits";
import { ApiError } from "@/web/lib/api/client";

export interface TextLimit {
  name: string;
  max: number;
}

export type TextLimits = Partial<Record<string, TextLimit>>;

const TITLE = { name: "Title", max: MAX_TITLE_LENGTH };

export const SUBTASK_TEXTS = { title: TITLE };
export const TASK_TEXTS = {
  title: TITLE,
  description: { name: "Description", max: MAX_TEXT_LENGTH },
};
export const COMMENT_TEXTS = { body: { name: "Comment", max: MAX_TEXT_LENGTH } };

const counted = (length: number) => length.toLocaleString("en-US");

function problemWithLength({ name, max }: TextLimit, text: string): string | null {
  if (text.length <= max) return null;
  return `${name} can be ${counted(max)} characters at most. This one is ${counted(text.length)}.`;
}

export const problemWithTitle = (typed: string) => problemWithLength(TITLE, typed.trim());

export function findTooLong(body: unknown, limits: TextLimits): ApiError | null {
  if (typeof body !== "object" || body === null) return null;
  for (const [field, value] of Object.entries(body)) {
    const limit = limits[field];
    const problem = limit && typeof value === "string" ? problemWithLength(limit, value) : null;
    if (problem) return new ApiError(0, problem);
  }
  return null;
}
