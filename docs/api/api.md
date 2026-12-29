# API

## Overview

The API is a Hono application running inside a Cloudflare Worker. All API endpoints are mounted under `/api/*`. The entry point is `src/api/index.ts`. It covers workspaces, projects, tasks (including bulk calendar import), labels, saved views, attachments, teams, invitations, notifications, search, dashboard, activity, webhooks, freshness, runtime config, Unsplash cover photo search, personal ICS calendar feeds, data export (per-project CSV and full-workspace JSON archive), workspace import (Cadence JSON and Trello board JSON), and API tokens for machine clients.

Every endpoint is described in [Endpoints](./endpoints.md) and, interactively, at `/api/docs`. Both are generated from the
route definitions: `bun run docs:endpoints` writes the page, and a test fails while it is out of date, so never edit it
by hand. Better Auth's own routes (`/api/auth/*`) are in neither. Endpoints whose address holds a credential, such as the calendar feed, are on the page but left out of `/api/docs`, which has a third-party "Try it" box.

Two authentication primitives are supported simultaneously:

- **Cookie sessions** for browser-based human users (managed by Better Auth — see [Auth](../auth/auth.md)).
- **Personal Access Tokens (PATs)** for machine clients — Slackbots, GitHub Actions, internal tools, AI agents. See [API Tokens](./api-tokens.md) and [Integrations](./integrations.md).

A PAT in `Authorization: Bearer cdn_pat_…` takes precedence over any cookie on the same request. The two paths never mix — a malformed Bearer token returns `401` immediately rather than silently downgrading to cookie auth, which would otherwise enable a downgrade attack.

## Documentation

- [Endpoints](./endpoints.md) -- every endpoint, who may call it, its token scope, fields and replies (generated)
- [Middleware](./middleware.md) -- the global stack and its order, and how to mount the guards
- [Authorization](../auth/authorization.md) -- how access is decided, and why
- [Error Handling](./error-handling.md) -- error replies, status codes and logging
- [Rate Limiting](./rate-limiting.md) -- limits per endpoint, and how callers are counted
- [Validation](./validation.md) -- request validation middleware
- [How to Add a New Domain](../architecture/adding-a-domain.md) -- table, schemas, handlers, documented routes and their tests
- [Frontend API Client](./client.md) -- typed fetch wrapper for the frontend
- [CORS](./cors.md) -- allowed origins and headers
- [Email Service](./email.md) -- delivery via Resend (production) or console (development)
- [File Storage](./storage.md) -- uploads to Cloudflare R2
- [Webhooks](./webhooks.md) -- event types, payloads, signatures, retries, limits
- [API Tokens](./api-tokens.md) -- tokens for machine clients: scopes, project scoping, expiry, rotation, revocation
- [Integrations](./integrations.md) -- Slackbot and GitHub Actions walkthroughs
- [Export & Import](../guides/export-import.md) -- the export format, CSV export, importing Cadence JSON and Trello boards

## Shared code to know before writing a handler

Rules that must stay in one place. Call these rather than writing the check again.

| Module in `src/api/lib/`               | Owns                                                                                                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `access.ts`                            | who can reach a project and anything in it; `inIdList` for filtering by a list of ids of any length                                     |
| `assignee-validation.ts`               | who may be assigned a task. A requested assignee who can't open the project is a `400`; an inherited one (duplicate, repeat) is dropped |
| `client-id.ts`, `position-conflict.ts` | client-supplied ids and positions that are already taken                                                                                |
| `d1-limits.ts`                         | splitting inserts and lookups to stay under D1's 100 bound parameters per statement                                                     |
| `webhook-payloads.ts`                  | `dispatchWebhook(c, target, events)`, the only way to send a webhook event                                                              |
| `defer.ts`                             | `deferWork`, for work that runs after the response (notifications, email, webhooks)                                                     |
| `log-path.ts`                          | logging without leaking credentials ([Logging](./error-handling.md#logging))                                                            |
| `cover-image.ts`                       | covers. A row has an uploaded cover or an Unsplash one, never both, so every write sets both columns                                    |
| `pagination.ts`                        | cursors. Use the compound `date\|id` cursor when rows can share a date, or pages skip rows                                              |
| `unsplash.ts`                          | the Unsplash client; `null` without `UNSPLASH_ACCESS_KEY`, which routes answer with `503`                                               |
| `telemetry/`                           | events to Analytics Engine, the console or nowhere, chosen by `TELEMETRY_SINK`                                                          |

Completing, reopening and moving tasks share one path, `transitionTask` in `src/api/routes/tasks/transition.ts`, which also creates or removes the
next occurrence of a repeating task. Background jobs (webhook retries, cleanups, token revocation) run every 5 minutes from
`src/api/scheduled/`; one failing doesn't stop the others.

## Offline-safe writes

The web client queues writes made offline and replays them through these same endpoints when the connection returns (design: [Offline](../architecture/offline.md)). These mechanisms make a replay safe; PAT clients can use them too. Every refusal below carries a machine-readable `code` next to `error` (values in `src/shared/constants/offline-sync.ts`).

### `Idempotency-Key`

Send `Idempotency-Key: <key>` on any `POST`, `PUT`, `PATCH` or `DELETE` under `/api/*` (except `/api/auth/*`) to make a retry of that request safe. Keys are 1–255 characters of `A–Z a–z 0–9 _ -`; the web client sends `crypto.randomUUID()`. Without the header nothing changes.

Keys are scoped to the authenticated user, whether they arrive with a cookie session or a PAT (one user's PATs and browser sessions share one key space; two users never collide). Each key is bound to the request's method, path (query string included) and exact body bytes. Implemented by `src/api/middleware/idempotency.ts`, mounted after the auth session and before the PAT audit ledger.

| A request with a key that…                                                                          | Answer                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| has not been seen                                                                                   | Runs normally. A `2xx` JSON response of at most 1 MB is stored                                                                                                |
| was seen, completed, same request                                                                   | The stored status and body, with `Idempotent-Replayed: true`. The handler does not run again, so no second webhook, activity entry, notification or audit row |
| was seen with a different method, path or body                                                      | `422`, `code: "idempotency_mismatch"`                                                                                                                         |
| was seen, completed, and its reply was `no-store` (a new token, webhook secret or calendar address) | `409`, `code: "idempotency_not_replayable"`. The work was done, but the secret was shown once and not kept. To repeat it, send a new key                      |
| is still running (first seen under 60 s ago)                                                        | `409`, `code: "idempotency_in_progress"`, `Retry-After: 1`                                                                                                    |
| was left pending over 60 s ago (crashed attempt)                                                    | Taken over and run                                                                                                                                            |
| is malformed                                                                                        | `400`                                                                                                                                                         |

A non-`2xx`, non-JSON or oversized response is not stored, so a retry with the same key runs the handler again. That includes a `204 No Content` (e.g. deleting a webhook): its retry runs the delete again and typically answers `404`. A key whose response was not stored is released, so the next request with it, whatever its body, runs as new. A replay carries only the stored status and JSON body, plus `Idempotent-Replayed: true`; other headers of the first response are not stored. Completed keys are kept for 30 days (`IDEMPOTENCY_TTL_DAYS`), then removed by the scheduled handler; a retry after that runs again, which client-supplied ids below turn into a `409` rather than a duplicate. A request with no authenticated user ignores the header and is handled as if it had none.

Multipart bodies are fingerprinted byte for byte, boundary included, so a retry must resend the identical bytes or it is a mismatch.

### `Cadence-Account`

Send `Cadence-Account: <user id>` to make a request run only as that person. If the session or token belongs to someone
else, the answer is `409`, `code: "account_mismatch"`, and nothing runs. If the session can't be looked up, it is `503`. Use it when
several people take turns on one client, such as two browser tabs sharing a cookie. Without the header nothing changes.

### Client-supplied ids

`POST` creates for tasks, subtasks, comments, task groups, project labels and saved views accept an optional `id` (UUID). The row is created with that id, so an offline client can move, edit or comment on a row before the server has seen it. If any row of that type already has the id — in any project — the create answers `409`, `code: "id_conflict"`, and writes nothing.

### Description compare-and-set

`PATCH /api/tasks/:taskId` accepts `descriptionBase`: the description the edit started from. Sent together with `description`, the patch applies only if the stored description still equals it (`null` and `""` count as equal); otherwise the answer is `409`, `code: "description_conflict"`, nothing in the patch is applied, and the body carries the current task under `task` in the `GET /api/tasks/:taskId` shape. `descriptionBase` is never stored and never appears in webhook `changes`. See [Endpoints](./endpoints.md#patch-apitaskstaskid).

### Stale positions and deletes

- **Positions.** `PATCH /api/tasks/:taskId/move`, `PATCH /api/task-groups/:taskGroupId/reorder` and a `position` on `PATCH /api/subtasks/:subtaskId` write the client's fractional index. When a sibling already holds it, the row lands immediately after it instead of failing.
- **Freshness.** `GET /api/projects/:projectId/freshness` also returns `taskCount` and `taskGroupCount`, and `GET /api/workspaces/:workspaceId/freshness` returns `projectCount` and `taskCount`. Deletes are hard and move no `updatedAt`, so a changed count is how a poller sees one. See [Endpoints](./endpoints.md#get-apiprojectsprojectidfreshness).
