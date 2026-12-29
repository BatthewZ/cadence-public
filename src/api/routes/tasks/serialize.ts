import { parseRecurrenceRule } from "../../../shared/lib/recurrence";
import type { RecurrenceRule } from "../../../shared/types/recurrence";

export type SerializedTask<T> = Omit<T, "recurrenceRule"> & {
  recurrenceRule: RecurrenceRule | null;
};

export function serializeTask<T extends { recurrenceRule: string | null }>(
  row: T
): SerializedTask<T> {
  return { ...row, recurrenceRule: parseRecurrenceRule(row.recurrenceRule) };
}
