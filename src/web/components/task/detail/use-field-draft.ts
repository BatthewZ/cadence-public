import { useEffect, useMemo, useRef, useState } from "react";

import { type EditDraft, isChanged, type TaskDraftsState, withDraft } from "./task-drafts";

export interface DraftSlot {
  draft: EditDraft | null;
  latest: () => EditDraft | null;
  put: (draft: EditDraft | null) => void;
}

export function keptDraft(
  [drafts, changeDrafts, latestDrafts]: TaskDraftsState,
  field: string
): DraftSlot {
  const draftIn = ({ fields }: typeof drafts) =>
    Object.hasOwn(fields, field) ? fields[field] : null;
  return {
    draft: draftIn(drafts),
    latest: () => draftIn(latestDrafts()),
    put: (next) => {
      if (!next && !draftIn(latestDrafts())) return;
      changeDrafts(({ fields }) => ({ fields: withDraft(fields, field, next) }));
    },
  };
}

export function useLocalDraft(): DraftSlot {
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const latest = useRef<EditDraft | null>(null);
  return useMemo(
    () => ({
      draft,
      latest: () => latest.current,
      put: (next) => {
        latest.current = next;
        setDraft(next);
      },
    }),
    [draft]
  );
}

export function useOnUnmount(run: () => void): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => () => latest.current(), []);
}

export interface FieldDraft {
  isOpen: boolean;
  isChanged: boolean;
  value: string;
  problem: string | null;
  start: () => void;
  change: (value: string) => void;
  cancel: () => void;
  save: () => void;
}

interface FieldDraftOptions {
  slot: DraftSlot;
  stored: string;
  commit: (value: string) => void;
  problemWith?: (value: string) => string | null;
}

export function useFieldDraft({
  slot: { draft, latest, put },
  stored,
  commit,
  problemWith = () => null,
}: FieldDraftOptions): FieldDraft {
  const [problem, setProblem] = useState(() => draft && problemWith(draft.text));

  const save = () => {
    const finished = latest();
    if (!finished) return;
    const found = isChanged(finished) ? problemWith(finished.text) : null;
    setProblem(found);
    if (found) return;
    put(null);
    if (isChanged(finished)) commit(finished.text);
  };
  // Not left to onBlur: React drops the blur of a field it removes.
  useOnUnmount(save);

  return {
    isOpen: draft !== null,
    isChanged: draft !== null && isChanged(draft),
    value: draft?.text ?? stored,
    problem,
    start: () => {
      if (!latest()) put({ text: stored, base: stored });
    },
    change: (text) => {
      put({ text, base: latest()?.base ?? stored });
      setProblem(null);
    },
    cancel: () => {
      put(null);
      setProblem(null);
    },
    save,
  };
}

export interface RestorableDraft extends FieldDraft {
  canRestore: boolean;
  restore: () => void;
}

export function useRestorableDraft(options: FieldDraftOptions): RestorableDraft {
  const { latest, put } = options.slot;
  const field = useFieldDraft(options);
  const [discarded, setDiscarded] = useState<EditDraft | null>(null);

  return {
    ...field,
    canRestore: discarded !== null,
    start: () => {
      setDiscarded(null);
      field.start();
    },
    cancel: () => {
      const draft = latest();
      setDiscarded(draft && isChanged(draft) ? draft : null);
      field.cancel();
    },
    restore: () => {
      setDiscarded(null);
      put(discarded);
    },
  };
}
