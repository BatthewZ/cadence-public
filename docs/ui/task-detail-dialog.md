# Task detail

One task, with everything that can be changed about it. It has one body and two frames:

| Part                                            | Where it appears                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `TaskDetailPanel` (`components/task/detail/`)   | a panel at the side of a project, opened by `?task=<id>` in the URL     |
| `TaskDetailDialog` (`components/task/`)         | a dialog over the workspace dashboard and My Tasks, outside any project |
| `TaskDetailContent` (`components/task/detail/`) | the body both of them show                                              |

Put a new feature in `TaskDetailContent`, so it appears in both. The frames only open, close and handle focus.

```tsx
<TaskDetailDialog taskId={taskId} members={members} open onClose={close} />
```

## Where the task comes from

The body renders the cached task query. There is no local copy: a change is written to the cache by
[a write definition](../architecture/offline.md#making-another-write-offline-capable), so the board behind it, a
reopened panel and a reload all show the same thing. A teammate's change appears when the freshness poll refetches,
which waits until this device has nothing unsaved.

Outside its project the dialog has to find out what the person may do. Until it knows, `RoleNotice` says so instead of
refusing.

## Typed text is never lost

Text being typed is kept apart from the task (`task-drafts.ts`), so a refetch can't overwrite it.

- **Title, cost and dates save when you leave them,** however you leave: clicking away, switching task or closing the
  panel. A value that can't be saved stays, with the reason beside it.
- **Description, comments and new subtasks wait** for Save, Comment or Enter. Close the task and come back, and the text is still there.
- **Escape in a field discards that edit, not the task.** For the title, the description and edited comments it says "Edit discarded" and offers **Restore**.
- Drafts are held in memory. Signing out clears them, and so does reloading the page.

**Trap:** don't rely on `onBlur` alone to save a field. React drops the blur of a field it removes, so `useFieldDraft`
also saves when the field unmounts.

A description someone else changed meanwhile isn't overwritten. The editor stays open with your text and a toast
offers **Copy my version**. Saving again then replaces theirs, knowingly.

## Behaviour worth knowing

- The **Completed** button offers **Mark incomplete**. Moving a task into or out of a done column completes or reopens
  it too, and says when the next occurrence of a repeating task was created or removed.
- Deleting a comment, an attachment or the task asks first.
- A new subtask or comment can be edited, dragged or deleted at once. It gets its final id in the browser, and later
  changes wait behind its creation.
- Escape closes only the innermost thing: a picker, then the edit, then the task (`use-innermost-escape.ts`).
- Closing returns focus to what opened the task, or to the nearest earlier opener still on the page (`use-return-focus.ts`).
- Uploading, changing the cover and duplicating need a connection.
