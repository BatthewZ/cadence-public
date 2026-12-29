type GroupRef = { id: string; position: string; isCompletionGroup: boolean };

function comesBefore(a: GroupRef, b: GroupRef): boolean {
  return a.position === b.position ? a.id < b.id : a.position < b.position;
}

function firstGroup(groups: readonly GroupRef[], isCompletionGroup: boolean): GroupRef | null {
  return groups
    .filter((group) => group.isCompletionGroup === isCompletionGroup)
    .reduce<GroupRef | null>(
      (first, group) => (first && comesBefore(first, group) ? first : group),
      null
    );
}

export function completionTarget(
  groups: readonly GroupRef[],
  currentGroupId: string,
  complete: boolean
): string | null {
  if (complete) {
    const target = firstGroup(groups, true);
    return target && target.id !== currentGroupId ? target.id : null;
  }
  const current = groups.find((group) => group.id === currentGroupId);
  return current?.isCompletionGroup ? (firstGroup(groups, false)?.id ?? null) : null;
}

export function completionAfterMove(from: GroupRef, to: GroupRef, completed: boolean): boolean {
  return from.id === to.id ? completed : to.isCompletionGroup;
}
