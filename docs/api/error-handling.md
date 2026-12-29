# Error Handling

## `errorResponse()` Helper (`src/api/lib/error-response.ts`)

All error responses across middleware and route handlers use the `errorResponse()` helper. This guarantees a consistent error envelope that always includes `requestId`.

```ts
import { errorResponse } from "../lib/error-response";

// Usage in a handler:
return errorResponse(c, "Not found", 404);

// With extra fields:
return errorResponse(c, "Validation failed", 400, { details: [...] });
```

Every error response has this shape:

```json
{
  "error": "Not found",
  "requestId": "a1b2c3d4-..."
}
```

The one exception is the Zod validation failure body, which is built by `validationHook` with `c.json()` and carries `details` but no `requestId` — see [Validation Middleware](./validation.md#validation-error-response).

A second helper, `throwWithContext(error, context)`, re-throws an error with a contextual prefix on the message (e.g. `[createTask] original message`) while preserving the stack trace. This is used in `try/catch` blocks to add handler context to unexpected errors before they reach the global handler.

## Global Error Handler

`onError` (`src/api/middleware/on-error.ts`) answers anything a handler or middleware throws:

- An `HTTPException` below 500 keeps its status and message. Hono throws one for a malformed JSON body or upload (`400`).
- Anything else is logged with its stack and answered `500 Internal Server Error`. The cause is never sent to the client.

Better Auth handles its own errors. `createAuth` routes both its logger and its unexpected errors through the same
logging helper, because its default would print them unredacted.

## Logging

Use `logError`, `logWarning` and `logInfo` from `src/api/lib/log-path.ts`. Lint refuses `console` in the rest of
`src/api`. Each call writes one JSON line with `level` and `message`, the fields you pass and, for a caught error,
`error`, `stack` and `cause`.

```ts
logError("Failed to send invitation email", { invitationId, workspaceId }, error, c);
```

- Put ids and statuses in fields, not in the message, so logs can be searched by them.
- Pass the caught error as it is. The helper redacts it: a failed query carries its values in the error, which can
  include password hashes, tokens and addresses.
- Pass `loggablePath(c)` for a path. The type refuses a plain string, because some URLs are credentials.
- Name people by id, never by email address.

## Status Code Conventions

| Status | Used for                                                                                                                                                                                                          |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | The request was understood but is not a legal thing to ask for — validation failures, and states like "you are already a member of this workspace" or "this invitation has expired"                               |
| `401`  | No credential, or a credential that does not resolve to a user                                                                                                                                                    |
| `403`  | Authenticated, but not permitted — insufficient workspace/project role, an API token missing a scope, an API token outside its workspace or project selection, or an endpoint that refuses API tokens entirely    |
| `404`  | The resource does not exist — **and**, on a small set of capability-URL routes, the case where the caller is not permitted to read it (see below)                                                                 |
| `409`  | A conflict with existing state that the caller could not have known about: a workspace slug already taken (on create or rename), a label or view name already used, or an invitation that stopped being `pending` |
| `413`  | Upload larger than the endpoint's cap, rejected before parsing                                                                                                                                                    |
| `429`  | Rate limit exceeded (see [Rate Limiting](./rate-limiting.md))                                                                                                                                                     |
| `500`  | Unexpected — never carries detail                                                                                                                                                                                 |
| `503`  | A required binding (R2 storage, an external API key) is not configured on this deployment, or the session lookup failed for a request that names its account ([`Cadence-Account`](./api.md#cadence-account))      |

### 403 vs 404 for an unauthorized read

The default is `403`. It is the honest answer whenever the caller addressed the resource by an id they legitimately hold — from a listing, a URL in the app, a webhook payload — because in that case "you lack permission" tells them nothing they could not already infer.

A small set of routes answer `404` instead, uniformly, for both "does not exist" and "not yours":

- `GET /api/uploads/:purpose/:userId/:filename` — see [File Storage](./storage.md#get-apiuploadspurposeuseridfilename)
- The calendar ICS feed, which is addressed by a feed token
- Notification rows belonging to another user

What these have in common is that the URL is an unguessable capability rather than an addressable id: nothing in the product hands a caller one of these URLs for a resource they cannot read. Answering `403` would therefore convert a URL that leaked into a browser history, a referrer header or a log line into a confirmation that the resource exists. The uniform `404` gives back exactly one bit — the URL works, or it does not.

### API-token refusals

Requests authenticated with a Personal Access Token have three additional ways to earn a `403`, and the wording is deliberately not uniform across them:

| Cause                                                                                                                                             | Body                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Token lacks the capability scope for this route                                                                                                   | `Insufficient scope: requires <resource>:<action>` |
| Token belongs to another workspace, or the target project is outside a `projectScope: "selected"` token's list, or the owning user lacks the role | `Forbidden`                                        |
| The route refuses machine credentials at any scope                                                                                                | `API tokens cannot <action>`                       |

The scope message names the missing scope because the caller has already proven possession of the token, and telling an integration developer exactly which scope to add is the entire point. The binding failures are deliberately indistinguishable from each other and from a role failure ([why](../auth/authorization.md#what-a-refusal-says)).

A token with `projectScope: "selected"` is additionally refused with a plain `403 Forbidden` on workspace-wide actions, rather than being served a narrowed result — the whole-workspace export, deleting the workspace, removing a workspace member, and managing workspace-wide webhooks. There is no partial form of those operations, so narrowing them would perform something other than what was asked. Workspace-wide _listing_ endpoints do narrow instead, returning only the token's projects.

### Invitation accept

`POST /api/invitations/accept` is the densest status surface in the API, so its full ladder is worth stating in one place. Checks run in this order, and each returns before the next is reached:

| Condition                                                    | Status                                                      |
| ------------------------------------------------------------ | ----------------------------------------------------------- |
| Request authenticated with an API token                      | `403 API tokens cannot accept invitations`                  |
| No invitation matches the supplied `token` or `invitationId` | `404 Invitation not found`                                  |
| Invitation is not `pending` (already accepted, or revoked)   | `409 Invitation is <status>`                                |
| Invitation has expired                                       | `400 Invitation has expired`                                |
| The signed-in account's email is not the invited address     | `403 This invitation was sent to a different email address` |
| The caller is already a member of that workspace             | `400 You are already a member of this workspace`            |
| Two accepts raced and this one lost the claim                | `409 Invitation is <status>`                                |
| The membership already existed, found on rollback            | `400 You are already a member of this workspace`            |

The last two rows matter: losing a race and simply arriving late are the same fact from the caller's side, so they return byte-identical bodies. A client must never have to branch on timing it cannot observe. See [Atomic Multi-Write: `acceptInvitation`](#atomic-multi-write-acceptinvitation) for how the single batch produces those outcomes.

`GET /api/invitations/pending` refuses tokens the same way, with `403 API tokens cannot list invitations`; so does the invite-link copy endpoint, with `403 API tokens cannot retrieve invitation links`. Reviewing, accepting and sharing an invitation are human actions taken from a browser — an invitation is itself a credential, and a machine credential must not be able to mint or harvest another one.

## Non-Fatal Error Handling

Some handler operations are supplementary — their failure should not abort the primary action. These are wrapped in targeted `try/catch` blocks that log the error and allow the response to proceed with partial data or without the side effect.

**Categories of non-fatal operations:**

- **Activity logging** (`logActivity`) — If recording an activity entry fails after a task was already created/updated, the task mutation is still valid.
- **Notifications** (`createNotification`) — Assignment, invitation, and membership notifications are best-effort. Handlers use either `try/catch` or `.catch()` to swallow failures.
- **Supplementary dashboard queries** — Cost aggregation, budget, and cost-per-member queries in the dashboard handlers are individually wrapped. If one fails, the dashboard returns zeroed/empty data for that section while the rest of the response remains intact.

All non-fatal catches log with `logError` so failures are observable in structured logs.

## Batching with `db.batch()`

Handlers use `db.batch()` to combine multiple D1 statements into a single round-trip. This serves two purposes:

### Atomic write batching

Write batches are atomic — if any statement fails, none are applied.

- **`createProject`** — Inserts the project, creator as admin member, and default task groups in a single `db.batch()` call.
- **`createWorkspace`** — Inserts the workspace and owner membership in a single `db.batch()` call. Catches unique-constraint violations on the `(ownerId, slug)` composite index and returns `409` instead of a generic `500`.
- **`deleteProject`** — Deletes tasks then the project in a single ordered batch (task → project ordering preserves FK constraint behavior).
- **`deleteAttachment`** — Batches DB record deletes and runs them concurrently with the R2 object deletion via `Promise.all`.

### Read batching

When a handler needs multiple independent lookups before it can proceed (e.g., verify a task exists, verify a label exists, check assignment count), these are batched into a single `db.batch()` call to reduce latency. This pattern is used across all handler files — see [Drizzle Query Examples: Batch](../database/query-examples.md#batch-multiple-queries).

> **SQL aliases** — Batch queries that join tables with overlapping column names (e.g., `task.id` vs `project.id`) use explicit `.as()` aliases to prevent D1 result-mapping collisions.

### `.returning()` optimization

Where a handler previously did `SELECT` then `DELETE` (or `UPDATE`), the mutation now uses `.returning()` to combine both into a single query. For example, `markAsRead` and `deleteNotification` use `update(...).returning()` and `delete(...).returning()` to detect not-found in the same statement as the mutation.

## Multi-Step Rollback

Handlers that cannot be fully batched (e.g., where a later step depends on the result of an earlier one in ways that prevent batching) use try/catch with manual cleanup to maintain consistency — the attachment and avatar upload handlers do this because an R2 object and a D1 row cannot share a transaction.

Cleanup `.catch()` calls on rollback deletes ensure that a failed cleanup does not mask the original error.

> **Prefer a transaction to a compensation.** Manual cleanup is the fallback for steps that span systems (R2 objects, external APIs) and genuinely cannot share a transaction. When both writes are database writes, put them in one `db.batch()` — D1 runs a batch as a single implicit transaction, so there is no partial state to compensate for and no compensating write to get wrong. `acceptInvitation` below is the worked example of why.

## Atomic Multi-Write: `acceptInvitation`

Accepting an invitation must do two things — grant the workspace membership and consume the invitation — and they must both happen or neither. It is a single `db.batch()`:

1. `INSERT INTO workspace_member (...) SELECT ... FROM invitation WHERE id = ? AND status = 'pending'`
2. `UPDATE workspace SET updatedAt = ?`, under the same condition, so other members' screens notice the change
3. `UPDATE invitation SET status = 'accepted', acceptedAt = ? WHERE id = ? AND status = 'pending'`

All three are guarded on the same predicate, and the invitation is changed last so each sees it still pending. The insert must be `INSERT ... SELECT` rather than a plain `VALUES` insert because **a conditional `UPDATE` matching zero rows is a success in SQLite, not an error** — a naive pair of statements would happily grant membership from an invitation it had just failed to claim. Deriving the inserted row from the invitation row makes the insert a no-op in exactly the cases the claim is a no-op.

Three outcomes, all clean:

| Outcome                            | Result                                                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All statements apply               | `200` — member joined, invitation consumed                                                                                                                                            |
| Invitation was no longer `pending` | Nothing was written at all → `409 Invitation is <status>`                                                                                                                             |
| Caller is already a member         | Unique index on `(workspaceId, userId)` aborts and rolls the batch back → `400 You are already a member of this workspace`, and the invitation is left **pending** rather than burned |

**Don't split it into separate statements.** The `pending` check earlier in the handler is a read, not a lock. Inserting
first lets two accepts both pass it, and the loser hits the unique index as a `500`. Claiming the invitation first can
consume it and then stop before the membership exists, which locks the person out with nothing to retry.

**Don't recognise the failure by its error text.** When the batch aborts, the handler reads `workspace_member` again to
see whether the person is already a member. Matching D1's wording would turn this `400` back into a `500` when the wording changes.
