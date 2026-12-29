# Shared Hooks

Hooks in `src/web/hooks/` are used by more than one page. A hook used by one page lives in that page's `hooks/` folder.
This page helps you pick one, and explains the ones with a trap in them. Parameters and return types are in the code.

## Which hook

| You need                                          | Use                                                                                                                                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| To read something from the API                    | `useQuery` with a query from `src/web/lib/queries.ts`. Add it there when a second place needs it                                                                                                                             |
| To change something                               | `useWrite` with a definition from `src/web/lib/writes/` ([how](../architecture/offline.md#making-another-write-offline-capable)). A direct `api.*` call only for actions that can't work offline                             |
| To know what this person may do                   | `useWorkspacePermissions`, `useProjectPermissions` ([below](#usepermissions))                                                                                                                                                |
| Notice teammates' changes                         | `useProjectFreshness`, `useWorkspaceFreshness`. Mounted once by the layouts                                                                                                                                                  |
| **A task**                                        |                                                                                                                                                                                                                              |
| Act on a task from a card or row                  | `useTaskActions`                                                                                                                                                                                                             |
| Build a task's detail view                        | `TaskDetailContent` puts together `useTaskEditing`, `useTaskSubtasks`, `useTaskCommentActions`, `useTaskDetailActions`, `useTaskCover`, `useTaskComments` and `useTaskAttachments`. See [Task detail](task-detail-dialog.md) |
| Filter tasks, with the filters in the URL         | `useTaskFilters`, `useTaskFilterControls`                                                                                                                                                                                    |
| Select several tasks                              | `useMultiSelect`. Escape clears the selection                                                                                                                                                                                |
| **Lists and feeds**                               |                                                                                                                                                                                                                              |
| Labels, saved views                               | `useLabels`, `useSavedViews`; for a whole workspace, `useWorkspaceLabels` ([below](#useworkspacelabels))                                                                                                                     |
| Projects or columns across a workspace            | `useWorkspaceProjects`, `useWorkspaceTaskGroups`                                                                                                                                                                             |
| A dashboard or activity feed                      | `useProjectDashboard`, `useProjectActivity`, `useWorkspaceActivity`                                                                                                                                                          |
| Notifications, invitations, webhooks              | `useNotificationMutations`, `useInvitationActions`, `useWebhooks(owner)`, where the owner is a workspace or a project                                                                                                        |
| **Covers and files**                              |                                                                                                                                                                                                                              |
| A project's or task's cover                       | `useProjectCover`, `useTaskCover`. Both change it through `useCoverChange`                                                                                                                                                   |
| Upload a file                                     | `useFileUpload`                                                                                                                                                                                                              |
| Search Unsplash, or know whether it is set up     | `useUnsplashSearch`, `useFeatures`                                                                                                                                                                                           |
| **Interface**                                     |                                                                                                                                                                                                                              |
| Something that floats: a menu, tooltip or popover | `useFloating`, but look at `Popover`, `DropdownMenu` and `Tooltip` first                                                                                                                                                     |
| Close on an outside click, or keep focus inside   | `useClickOutside`, `useFocusTrap`                                                                                                                                                                                            |
| Drag and drop                                     | `useDndSensors`, never dnd-kit's sensors directly                                                                                                                                                                            |
| Keyboard shortcuts                                | `useHotkey`; `useHotkeyChord` for two keys in turn; `useChordIndicator` to show the first was pressed                                                                                                                        |
| `@mentions` in a text field                       | `useMentionAutocomplete`, already part of `MarkdownEditor`                                                                                                                                                                   |
| Form errors from a Zod schema                     | `useFieldErrors`                                                                                                                                                                                                             |
| The theme                                         | `useTheme`; `useForceDefaultTheme` on public pages                                                                                                                                                                           |
| Small helpers                                     | `useDebounce`, `useDocumentTitle`, `usePrefersReducedMotion`, `useRecents`, `useFavorites`                                                                                                                                   |

## usePermissions

`useWorkspacePermissions` and `useProjectPermissions` only decide what to show. The server decides what is allowed.

While `isResolved` is false, a missing permission means "not known yet". Don't show a refusal for it, or people who may
edit see a flash of "you can't". `RoleNotice` handles this, and lets the person retry when their role failed to load.

## useClickOutside

Some clicks outside the element don't count, because closing would surprise the person:

- **The press began inside.** Dragging to select text past the edge ends in a click outside, and closing would lose the edit.
- **The click was in a floating menu or an open dialog.** These are drawn elsewhere in the page but belong to the element that opened them.
- **The click was on the button that opened it** (its `aria-controls` names the element). The button closes it itself; doing both would reopen it.
- **The clicked thing has since been removed,** as when a row deletes itself.

It starts listening one frame late, so the click that opened the element doesn't close it.

## useDndSensors

Mouse and touch have separate sensors. A mouse drag starts after 5 px. A touch drag starts after holding still for
220 ms, so one finger can both scroll a list and reorder it. dnd-kit's `PointerSensor` can't do that: on a phone the
browser takes the gesture for scrolling and the drag never starts.

**Trap:** a button inside something draggable has to stop `pointerdown`, `mousedown` **and** `touchstart`, or pressing
it can start a drag. See `stopDragActivation` in `src/web/pages/ProjectBoard/components/TaskCard.tsx`.

## useFloating

Wraps `@floating-ui/react` with the project's defaults: it flips and shifts to stay on screen and limits its height to
the space there is. Import the interaction hooks (`useDismiss`, `useRole` and so on) from here too.

## useFocusTrap

Keeps Tab inside the element, and gives focus back when it ends. A native `<dialog>` does this by itself, so use it only
for overlays that aren't one.

## useFileUpload

`validate` only checks; call it before `upload`. It needs a connection: uploads are never queued.

## useFeatures

What this server has set up, such as Unsplash. Treat missing data as "off", so nothing appears that wouldn't work.

## useUnsplashSearch

Never retries by itself. A `429` or `503` is shown at once, because a retry would use up the shared limit.

## useWorkspaceLabels

Labels belong to projects, so "Bug" in two projects is two rows. This list merges them by name and returns no ids:
filter by **name**. Using one row's id would quietly limit the filter to one project.

## useForceDefaultTheme

Removes the theme while a public page is shown and restores it afterwards. It doesn't touch the saved choice, which the
script in `src/web/index.html` uses to avoid a flash of the wrong theme.
