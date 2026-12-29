import { useCallback, useState, useSyncExternalStore } from "react";

export interface EditDraft {
  text: string;
  base: string;
}

export type EditDrafts = Readonly<Record<string, EditDraft>>;

export interface TaskDrafts {
  comment: string;
  subtask: string;
  description: EditDraft | null;
  commentEdits: EditDrafts;
  fields: EditDrafts;
}

export type ChangeDrafts = (change: (drafts: TaskDrafts) => Partial<TaskDrafts>) => void;
export type TaskDraftsState = readonly [
  drafts: TaskDrafts,
  change: ChangeDrafts,
  latest: () => TaskDrafts,
];

const NO_DRAFTS: TaskDrafts = {
  comment: "",
  subtask: "",
  description: null,
  commentEdits: {},
  fields: {},
};

let draftsOfThisSignIn = new Map<string, TaskDrafts>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const tellListeners = () => listeners.forEach((listener) => listener());

const isEmpty = ({ comment, subtask, description, commentEdits, fields }: TaskDrafts) =>
  !comment &&
  !subtask &&
  !description &&
  Object.keys(commentEdits).length === 0 &&
  Object.keys(fields).length === 0;

export const isChanged = ({ text, base }: EditDraft): boolean => text !== base;

const changedIn = (drafts: EditDrafts): EditDrafts =>
  Object.fromEntries(Object.entries(drafts).filter(([, draft]) => isChanged(draft)));

export function onlyChanged({
  description,
  commentEdits,
  fields,
}: TaskDrafts): Partial<TaskDrafts> {
  return {
    description: description && isChanged(description) ? description : null,
    commentEdits: changedIn(commentEdits),
    fields: changedIn(fields),
  };
}

export function withDraft(drafts: EditDrafts, id: string, draft: EditDraft | null): EditDrafts {
  const next = new Map(Object.entries(drafts));
  if (draft) next.set(id, draft);
  else next.delete(id);
  return Object.fromEntries(next);
}

export function forgetTaskDrafts(): void {
  draftsOfThisSignIn.clear();
  // Not only clear(): a write refused later would put its text back into the same map.
  draftsOfThisSignIn = new Map();
  tellListeners();
}

export function useTaskDrafts(ownerId: string, taskId: string): TaskDraftsState {
  const [draftsByTask] = useState(() => draftsOfThisSignIn);
  const key = `${ownerId}/${taskId}`;
  const latest = useCallback(() => draftsByTask.get(key) ?? NO_DRAFTS, [draftsByTask, key]);
  const drafts = useSyncExternalStore(subscribe, latest);

  const change = useCallback<ChangeDrafts>(
    (changeOf) => {
      const before = latest();
      const after = { ...before, ...changeOf(before) };
      if (isEmpty(after)) draftsByTask.delete(key);
      else draftsByTask.set(key, after);
      tellListeners();
    },
    [draftsByTask, key, latest]
  );

  return [drafts, change, latest];
}
