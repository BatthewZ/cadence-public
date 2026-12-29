import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { type CalendarDay, localToday, toCalendarDay } from "@/shared/lib/calendar-day";
import { Input } from "@/web/components/form/Input";
import { formatDay } from "@/web/util/date";
import { cn } from "@/web/util/style/style";

import { FieldProblem } from "./detail/FieldProblem";
import { type DraftSlot, useLocalDraft, useOnUnmount } from "./detail/use-field-draft";

const FIRST_FOUR_DIGIT_YEAR_DAY = "1000-01-01";
const LAST_FOUR_DIGIT_YEAR_DAY = "9999-12-31";

interface DateFieldProps {
  label: string;
  value: string | null | undefined;
  onSave: (day: CalendarDay | null) => void;
  min?: string | null;
  max?: string | null;
  disabled?: boolean;
  clearable?: boolean;
  clearControl?: ReactNode;
  kept?: DraftSlot;
  className?: string;
  fieldClassName?: string;
}

const inWords = (day: CalendarDay) =>
  formatDay(day, { month: "short", day: "numeric", year: "numeric" });

function problemWith(day: string, min: CalendarDay | null, max: CalendarDay | null): string | null {
  if (!day) return null;
  if (day < FIRST_FOUR_DIGIT_YEAR_DAY) {
    return `Enter the year in full, like ${localToday().slice(0, 4)}`;
  }
  if (min && day < min) return `Choose ${inWords(min)} or later`;
  if (max && day > max) return `Choose ${inWords(max)} or earlier`;
  return null;
}

export function DateField({
  label,
  value,
  onSave,
  min,
  max,
  disabled = false,
  clearable = false,
  clearControl,
  kept,
  className,
  fieldClassName,
}: DateFieldProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastInput = useRef<HTMLInputElement | null>(null);
  const isTyping = useRef(false);
  const isWaitingToClose = useRef(false);
  const isEditedThisVisit = useRef(false);
  const problemId = useId();
  const local = useLocalDraft();
  const { draft, latest, put } = kept ?? local;

  const saved = toCalendarDay(value) ?? "";
  const shown = draft?.text ?? saved;
  const minDay = toCalendarDay(min);
  const maxDay = toCalendarDay(max);
  const clearLabel = `Clear ${label.toLowerCase()}`;
  const [problem, setProblem] = useState(() => draft && problemWith(draft.text, minDay, maxDay));

  const finish = (input: HTMLInputElement) => {
    const found = input.validity.badInput
      ? "Enter a full date that exists, or clear it"
      : problemWith(input.value, minDay, maxDay);
    setProblem(found);
    if (found) return;
    const typed = latest();
    put(null);
    const isOutdated = typed?.base !== saved && !isEditedThisVisit.current;
    const isNew = typed && !isOutdated && input.value !== typed.base && input.value !== saved;
    if (isNew) onSave(toCalendarDay(input.value));
  };

  const putIn = (day: string) => {
    if (inputRef.current) inputRef.current.value = day;
    put(null);
    setProblem(null);
  };

  const clear = () => {
    putIn("");
    onSave(null);
  };

  useOnUnmount(() => {
    const input = lastInput.current;
    const outlivesTheField = kept || isWaitingToClose.current;
    if (!input || !latest() || !outlivesTheField) return;
    // Not kept: the browser reports a half-typed day as "", which would come back as a cleared date.
    if (input.validity.badInput) put(null);
    else finish(input);
  });

  useEffect(() => {
    const group = groupRef.current;
    const input = inputRef.current;
    lastInput.current = input;
    if (!group || !input) return;

    const noteTyping = () => {
      isTyping.current = true;
      setTimeout(() => (isTyping.current = false));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target === input) {
        noteTyping();
        if (event.key === "Enter") finish(input);
      }
      const isUnchanged = input.value === saved && !input.validity.badInput;
      if (event.key !== "Escape" || isUnchanged) return;
      event.preventDefault();
      event.stopPropagation();
      putIn(saved);
    };
    const onChange = () => {
      if (isTyping.current) return;
      if (!latest()) put({ text: input.value, base: saved });
      finish(input);
    };

    group.addEventListener("keydown", onKeyDown, { capture: true });
    input.addEventListener("keypress", noteTyping);
    input.addEventListener("change", onChange);
    return () => {
      group.removeEventListener("keydown", onKeyDown, { capture: true });
      input.removeEventListener("keypress", noteTyping);
      input.removeEventListener("change", onChange);
    };
  });

  return (
    <div
      ref={groupRef}
      onBlur={({ currentTarget, relatedTarget }) => {
        // Not only the field's own controls: a menu focuses every item the pointer passes over.
        const surroundings = currentTarget.closest('[role="menu"]') ?? currentTarget;
        isWaitingToClose.current = !isTyping.current && surroundings.contains(relatedTarget);
        if (!isWaitingToClose.current && inputRef.current) finish(inputRef.current);
      }}
      onMouseDown={(e) => {
        if (e.target !== inputRef.current) e.preventDefault();
      }}
    >
      <div className={fieldClassName}>
        <div className="flex items-center gap-1">
          <Input
            ref={inputRef}
            type="date"
            aria-label={label}
            aria-invalid={problem !== null}
            aria-describedby={problem ? problemId : undefined}
            value={shown}
            min={minDay ?? undefined}
            max={maxDay ?? LAST_FOUR_DIGIT_YEAR_DAY}
            disabled={disabled}
            onChange={(e) => {
              isEditedThisVisit.current = true;
              put({ text: e.target.value, base: latest()?.base ?? saved });
              setProblem(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
            }}
            className={cn(!shown && "text-fg-muted", className)}
          />
          {clearable && shown && !disabled && (
            <button
              type="button"
              aria-label={clearLabel}
              title={clearLabel}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-fg-muted duration-fast hover:bg-surface-2 hover:text-fg-secondary"
              onClick={() => (saved ? clear() : putIn(""))}
            >
              <X size={14} />
            </button>
          )}
          {clearable && !(shown && !disabled) && (
            <span aria-hidden="true" className="size-6 shrink-0" />
          )}
        </div>
        {problem && <FieldProblem id={problemId}>{problem}</FieldProblem>}
      </div>
      {clearControl && <div onClick={clear}>{clearControl}</div>}
    </div>
  );
}
