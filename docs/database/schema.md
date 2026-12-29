# Schema

Tables are defined in `src/db/schema/`, one file per domain. Those files are the reference for columns, indexes and
foreign keys. This page holds what they can't tell you: rules the database doesn't enforce, and why some tables look
the way they do.

| File                                     | Tables                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| `auth.ts`                                | `user`, `session`, `account`, `verification`. Better Auth owns these and their shape |
| `workspace.ts`, `team.ts`                | workspaces, teams and their members                                                  |
| `project.ts`                             | projects and their members                                                           |
| `task.ts`                                | columns (`task_group`), tasks, subtasks, comments, activity                          |
| `label.ts`, `saved-view.ts`              | project labels and which tasks have them; each person's saved filters                |
| `uploads.ts`, `task-attachment.ts`       | stored files, and the tasks they are attached to                                     |
| `notification.ts`, `invitation.ts`       | inbox and invitations                                                                |
| `webhook.ts`                             | webhooks and their deliveries                                                        |
| `api-token.ts`, `calendar-feed-token.ts` | credentials for integrations and calendars                                           |
| `audit-log.ts`                           | what API tokens changed, and workspace exports                                       |
| `idempotency-key.ts`                     | answers kept for safe retries                                                        |
| `legal-acceptance.ts`                    | who accepted which Terms                                                             |

## Rules the database doesn't enforce

- **Leaving a workspace.** Foreign keys act when a _user_ is deleted, not when someone leaves a workspace. Deleting a
  `workspace_member` row by hand leaves their project roles, team roles, tokens and calendar feed in place. Go through
  `removeMember` (`src/api/routes/workspaces/workspaces.handlers.ts`), which ends all of them in one batch. A leftover
  project role grants nothing either way ([why](../auth/authorization.md#the-workspace-is-the-outer-boundary)).
- **Invited addresses are canonical:** trimmed and lower-cased by `createInvitationSchema`, and folded in older rows by
  migration `0036`. That lets lookups by address use an exact match.
- **A cover is an upload or an Unsplash photo, never both** (`coverImageKey`, `coverUnsplash`). Every write goes through
  `src/api/lib/cover-image.ts`, which sets both columns.
- **A task's start date isn't after its due date.** The request schemas check it, and `updateTask` checks the merged result.
- **`task.sourceUid` comes only from a calendar import.** It can't be edited, and copies don't carry it, so it can be
  trusted to recognise an event imported before.
- **Roles, statuses and priorities are text columns.** Their values are in `src/shared/types/roles.ts`; webhook events
  are in `src/shared/types/webhook.ts`.

## `workspace.policy`

Workspace-wide settings such as "members may create projects" live in one JSON column.

- `NULL`, or a missing key, means "never chosen" and takes the default in code. So a new setting needs no migration, and
  nothing is ever filled in for old rows.
- Read it through `resolveWorkspacePolicy` (`src/shared/types/workspace-policy.ts`), never directly. Damaged JSON gives
  the defaults instead of an error, because every workspace page depends on this query.
- For the same reason, never put a rule that protects data in it: a damaged value would switch that rule to its default.
- Writes merge (`json_patch`), so two admins changing different settings don't undo each other.

## Credentials

- **API tokens and calendar feed tokens store an HMAC, never the token** ([how](../auth/authorization.md#how-a-token-is-checked)).
  Invitation tokens are still readable ([why](../auth/authorization.md#known-limit-invitation-tokens-are-stored-readable)).
- **`api_token.revokeAt` and `revokedAt` differ.** `revokeAt` is a planned end, set by rotation, and the token stops at
  that moment. `revokedAt` records that it ended. Rows are kept so past activity still names the token.
- **Calendar feeds have their own table.** Their secret sits in a URL that calendar providers store and log, so it must
  not be a credential that can call the API. One row per person and workspace means a new address replaces the old one.

## `audit_log`

One table for every kind of resource, because the question it answers is "what did this token do?", whatever it
touched. `apiTokenId` becomes null if the token is deleted, so a token can't erase its own trail.

## Positions

Columns, tasks and subtasks are ordered by a fractional index in `position`, unique among siblings. A new value goes
between two others without renumbering. Use `src/api/lib/position-conflict.ts` for writes: two people can pick the same
position at the same moment, and it retries or lands next to the one already there.
