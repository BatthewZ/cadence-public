# UI Components

The component library is built from scratch (no third-party UI kit). Every component uses the [design system tokens](../design-system/design-system.md), accepts a `className` prop for overrides via `cn()`, and uses `forwardRef`. No JS animation libraries — CSS only.

Each page says when to use a component and what to watch for. Props are typed in the source file named at its top.

## Layout Primitives

Structural components for page composition.

| Component                                            | Description                                     |
| ---------------------------------------------------- | ----------------------------------------------- |
| [Stack](layout.md#stack)                             | Vertical flex layout with responsive gap        |
| [Row](layout.md#row)                                 | Horizontal flex with alignment controls         |
| [Center](layout.md#center)                           | Centers content on both axes                    |
| [Container](layout.md#container)                     | Max-width wrapper (`sm`/`md`/`lg`/`xl`)         |
| [Divider](layout.md#divider)                         | Horizontal/vertical rule                        |
| [AuthenticatedLayout](layout.md#authenticatedlayout) | Pre-configured AppShell for authenticated pages |

[Layout docs →](layout.md)

## Application Shell

| Component                | Description                                                |
| ------------------------ | ---------------------------------------------------------- |
| [AppShell](app-shell.md) | Responsive sidebar + navbar grid layout with mobile drawer |

The `AppShell` is a compound component (`AppShell.Navbar`, `AppShell.Sidebar`, `AppShell.Main`, etc.) that provides the top-level page structure for authenticated views. See also [`AuthenticatedLayout`](layout.md#authenticatedlayout) which wraps AppShell with sign-out and navigation.

[AppShell docs →](app-shell.md)

## UI Components

General-purpose interactive and display primitives.

| Component                          | Description                                                         |
| ---------------------------------- | ------------------------------------------------------------------- |
| [Button](button.md)                | Variants: primary, secondary, ghost, ghost-inverse, danger, link    |
| [IconButton](icon-button.md)       | Square icon-only button                                             |
| [Card](card.md)                    | Surface container with padding and shadow                           |
| [Text](text.md)                    | Typography primitive with responsive text scaling                   |
| [Badge](badge.md)                  | Status/label indicator (success, warning, error, info)              |
| [Alert](alert.md)                  | Block-level status message                                          |
| [Spinner](spinner.md)              | Loading indicator                                                   |
| [Skeleton](skeleton.md)            | Loading placeholder                                                 |
| [Avatar](avatar.md)                | User avatar with image/initials fallback                            |
| [Dialog](dialog.md)                | Modal overlay using native `<dialog>`                               |
| [Tabs](tabs.md)                    | Animated tab bar (underline, pill, enclosed)                        |
| [Accordion](accordion.md)          | Expand/collapse sections                                            |
| [ConfirmDialog](confirm-dialog.md) | Confirmation modal for destructive actions (e.g., delete)           |
| [Breadcrumbs](breadcrumbs.md)      | Navigation trail with collapsible overflow                          |
| [Pagination](pagination.md)        | Page navigation with numbered buttons or compact view               |
| [EmptyState](empty-state.md)       | Centered placeholder for empty/no-results views                     |
| [Toast](toast.md)                  | Toast notifications via `ToastContext` with optional action buttons |
| [ErrorBoundary](error-boundary.md) | React error boundary with fallback                                  |
| QueryErrorRetry                    | Standardized error + retry UI for failed query states               |
| [Portal](portal.md)                | Renders children into a DOM node via `createPortal`                 |
| [FileUpload](file-upload.md)       | Drag-and-drop file upload dropzone                                  |

## Feature Components

These live with their feature, not in `components/ui/`. Lint (`eslint.config.js`) stops `ui/`, `layout/`, `form/` and `animation/` from importing features, contexts, pages or the API, stops everything but `App.tsx` and pages from importing a page, and reports any runtime import cycle.

| Component                                                                       | Location                        | Description                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CreateProjectDialog](create-project-dialog.md)                                 | `components/project/`           | Form dialog for creating a new project with name, icon, description, and optional budget/theme                                                                                                                                                                                                                                                                                                    |
| [TaskDetailContent / TaskDetailPanel / TaskDetailDialog](task-detail-dialog.md) | `components/task/`              | One task's details, in a side panel or a dialog                                                                                                                                                                                                                                                                                                                                                   |
| DateField                                                                       | `components/task/`              | A day field that keeps half-typed dates, shows why a day can't be saved, and saves when it is left                                                                                                                                                                                                                                                                                                |
| RoleNotice                                                                      | `components/shell/`             | Says that the person's role is still loading, or failed to load, with a retry                                                                                                                                                                                                                                                                                                                     |
| [ThemeSwitcher](theme-switcher.md)                                              | `components/theme/`             | Theme toggle component                                                                                                                                                                                                                                                                                                                                                                            |
| [AvatarUpload](avatar-upload.md)                                                | `pages/Settings/components/`    | Circular avatar upload with optimistic preview                                                                                                                                                                                                                                                                                                                                                    |
| [CoverImagePicker](cover-image-picker.md)                                       | `components/cover/`             | Modal with Upload + Unsplash tabs for selecting a cover image; Unsplash tab gated by `features.unsplash`                                                                                                                                                                                                                                                                                          |
| [Markdown / MarkdownEditor / EditableMarkdown](markdown.md)                     | `components/markdown/`          | Lite-markdown renderer + click-to-edit editor for task descriptions and comments. Renderer emits React elements directly (XSS-safe by construction); `@mention` rendering (formerly `MentionText`) is absorbed here                                                                                                                                                                               |
| NewProjectButton                                                                | `components/project/`           | The **New Project** button with the workspace's `allowMemberProjectCreation` policy already applied. Bundles the three things a refusal has to get right — disabled control, hover explanation, and the same sentence everywhere — so a new surface gets all of them by construction. A UX affordance only — `requireProjectCreation` on the server is what actually refuses                      |
| BulkActionBar                                                                   | `components/task/bulk-actions/` | Fixed bottom toolbar for multi-select task actions (priority, assign, move, due date, duplicate, delete) with optimistic updates                                                                                                                                                                                                                                                                  |
| DueDatePopover                                                                  | `components/task/`              | Shared date-picker popover for setting task due dates, with optional custom trigger and current-date display                                                                                                                                                                                                                                                                                      |
| CommandPalette                                                                  | `components/command-palette/`   | Unified search, navigation, favorites, recents, and quick actions overlay (Ctrl+K)                                                                                                                                                                                                                                                                                                                |
| KeyboardShortcutsDialog                                                         | `components/shell/`             | Modal listing all keyboard shortcuts, opened with `?`                                                                                                                                                                                                                                                                                                                                             |
| LabelChip                                                                       | `components/project/`           | Colored pill displaying a label name with its hex color                                                                                                                                                                                                                                                                                                                                           |
| LabelManagementDialog                                                           | `components/project/`           | CRUD dialog for managing project labels (create, edit, delete)                                                                                                                                                                                                                                                                                                                                    |
| ImportIcsDialog                                                                 | `components/project/`           | Dialog to import an `.ics` calendar into a project: client-side parse, event preview (with unreadable-event warnings), target task-group picker, and bulk create (1 MB file cap, 500-task limit, UID dedupe)                                                                                                                                                                                      |
| TaskLabelPicker                                                                 | `components/project/`           | Popover for assigning/removing labels on a task                                                                                                                                                                                                                                                                                                                                                   |
| TaskAttachmentSection                                                           | `components/task/detail/`       | File attachment list with drag-and-drop upload, image lightbox, and inline delete for task detail views                                                                                                                                                                                                                                                                                           |
| TaskContextMenuItems                                                            | `components/task/`              | Shared task context menu fragment (priority, assign, move-to-group, optional move up/down within-column reorder, due date, delete) using DropdownMenu sub-menus. The move up/down items render only when `onMoveUp`/`onMoveDown` are passed (board only — the non-drag reorder fallback) and disable at the column edges via `canMoveUp`/`canMoveDown`. Used by ProjectBoard and ProjectTimeline. |
| RecurrencePicker                                                                | `components/task/detail/`       | Popover for configuring a task's recurrence rule (frequency, interval, day-of-week, monthly mode, end date) with auto-apply on change                                                                                                                                                                                                                                                             |
| RecurrencePickerReadOnly                                                        | `components/task/detail/`       | Static display of a recurrence rule (non-interactive variant of RecurrencePicker)                                                                                                                                                                                                                                                                                                                 |

## Overlay Components

Floating UI components for contextual actions, information, and navigation. Built on `@floating-ui/react` via the shared [`useFloating`](hooks.md#usefloating) hook.

| Component                        | Description                                                     |
| -------------------------------- | --------------------------------------------------------------- |
| [Tooltip](tooltip.md)            | Hover/focus tooltip with configurable delay and placement       |
| [Popover](popover.md)            | Click-triggered floating dialog panel with focus trapping       |
| [DropdownMenu](dropdown-menu.md) | Menu with keyboard navigation, typeahead, and ARIA menu pattern |

## Data Components

Structured data display components for tabular content.

| Component                  | Description                                                               |
| -------------------------- | ------------------------------------------------------------------------- |
| [Table](table.md)          | Low-level compound table primitive with density, striping, and sort icons |
| [DataTable](data-table.md) | High-level typed table with sorting, selection, pagination, and loading   |

## Display Components

Rich visual components for content presentation.

| Component                      | Description                                    |
| ------------------------------ | ---------------------------------------------- |
| [StatCard](stat-card.md)       | Large number with trend indicator and count-up |
| [ProgressBar](progress-bar.md) | Animated fill bar with accessible markup       |

## Form Components

Input primitives and form structure.

| Component                                             | Description                                                    |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| [Field](forms.md#field)                               | Label + input + error wrapper                                  |
| [Label](forms.md#label)                               | Form label                                                     |
| [Input](forms.md#input)                               | Text input with focus styling                                  |
| [Textarea](forms.md#textarea)                         | Multi-line input                                               |
| [Select](forms.md#select)                             | Native select dropdown                                         |
| [Checkbox](forms.md#checkbox)                         | Styled checkbox                                                |
| [Radio](forms.md#radio)                               | Styled radio button                                            |
| [FieldError](forms.md#fielderror)                     | Inline validation error                                        |
| [FormActions](forms.md#formactions)                   | Button row for form submission                                 |
| [PasswordInput](forms.md#passwordinput)               | Password input with visibility toggle (eye/eye-off icon)       |
| [PasswordRequirements](forms.md#passwordrequirements) | Real-time password requirements checklist with met/unmet icons |
| [SearchInput](search-input.md)                        | Search input with icon, clear button, and Escape-to-clear      |

[Form docs →](forms.md)

## Animation Primitives

Behavioral wrappers that control how components appear, move, and transition.

| Component                                  | Description                           |
| ------------------------------------------ | ------------------------------------- |
| [ScrollReveal](animations.md#scrollreveal) | Animates children into view on scroll |

[Animation docs →](animations.md)

## Shared Auth Components

Form wrappers shared across authentication pages (Login, Register, ForgotPassword, ResetPassword). These live in `src/web/components/auth/`.

| Component | Description                                                                                                                                                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AuthForm  | Centralized auth page wrapper with Zod validation, optimistic error clearing, success message view, and render-prop children for field-level errors. Accepts `schema`, `onSubmit`, `title`, `description`, `footer`, and `getFormData` props. |

## Shared Dashboard Components

Domain-specific widgets shared between Dashboard and ProjectDashboard pages. These live in `src/web/components/dashboard/`.

| Component                | Description                                                                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ActivityFeed             | Timeline-style activity feed with infinite scroll, avatar display, relative timestamps, and a load-more button. Accepts pre-processed `ActivityFeedRow[]` with formatted messages and an optional `renderExtra` callback for context (e.g., project name). |
| OverdueTasksSection      | Alert banner listing overdue tasks with priority badges, assignee avatars, and relative due-date formatting. Accepts an optional `renderContext` callback for additional info per task (e.g., project name).                                               |
| SkeletonPrimitives       | Parameterized loading placeholders for dashboard cards: `SkeletonStatGrid`, `SkeletonBreakdownCard`, `SkeletonBarListCard`, `SkeletonListCard`, and `SkeletonActivityFeed`.                                                                                |
| TaskMetricsCards         | Three core metric cards (Active Tasks, Completed, Completion Rate) with animated counters. Supports `extraCards` slot for dashboard-specific additions and a `gridClassName` override.                                                                     |
| PriorityBreakdownSection | Horizontal bar chart showing task count per priority level (urgent, high, medium, low, none) with proportional colored bars                                                                                                                                |
| TeamWorkloadSection      | Sorted list of team members with avatar, task count, and progress bar showing relative workload                                                                                                                                                            |

## Offline and PWA Components

Sync status and app-update pieces. Sync components live in `src/web/components/sync/`, PWA ones in `src/web/components/pwa/`. The design is in [Offline mode](../architecture/offline.md).

| Component                              | Description                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SyncStatusBadge                        | Navbar badge for the write queue: hidden when online with nothing pending, otherwise "Offline · N to sync", "Syncing N…", "Retrying soon · N" or "Can't sync" (icon + count on narrow screens). Opens a popover listing queued writes, with **Retry now** and, for a stuck write, **Discard** (confirmed). `role="status"`, named "Sync status". |
| SyncNotices                            | Headless, mounted once in `App.tsx`. Toasts each queued write the server refused (several within 1 s share one toast). A refused description edit gets its own toast with **Copy my version**.                                                                                                                                                   |
| OfflineUnavailable                     | Empty state for a screen whose data was never loaded on this device while offline (instead of a spinner or a misleading error).                                                                                                                                                                                                                  |
| useOnlineOnly                          | `{ online, disabled, title }` for controls that need a connection; `title` is "Needs a connection" offline. `isUnavailableOffline(query)` tells a never-loaded query from a real error.                                                                                                                                                          |
| useSignOut / UnsyncedSignOutDialog     | The sign-out flow (user menu, ToS screen): disabled offline ("Sign out needs a connection"), asks to confirm when writes are still queued, and after the server ends the session deletes this device's data (`forgetThisDevice`, also called after account deletion).                                                                            |
| copyMyVersion                          | The **Copy my version** toast action for a refused description edit, online (`useTaskEditing`) and replayed (`SyncNotices`): puts the unsaved text on the clipboard, with a toast saying whether it worked.                                                                                                                                      |
| UpdatePrompt                           | "A new version of Cadence is available" card with **Reload** / **Not now**, mounted once in `App.tsx`; never reloads by itself.                                                                                                                                                                                                                  |
| InstallAppMenuItem / InstallHelpDialog | "Install app" in the user menu: the browser's install dialog where it exists, otherwise per-browser steps (iOS Safari: Share → Add to Home Screen).                                                                                                                                                                                              |

## Shared Utilities

Pure functions, without React, in `src/web/util/`:

- `task-display.ts`: priority labels, colours and order
- `date.ts`: due-date labels, "overdue", and the ends of a week or month. A due date is a calendar day, not a moment.
  Use `toCalendarDay` and `localToday` from `src/shared/lib/calendar-day.ts`, never `new Date(dueDate)`: west of
  Greenwich that shows the day before
- `format.ts`: file sizes and money (costs are stored in cents)
- `role-display.ts`: role names, badges and descriptions
- `array.ts`: `toggleArrayValue`, for filters with several values

## Shared Hooks

[Which hook to use, and their traps](hooks.md)
