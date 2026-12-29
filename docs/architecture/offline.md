# Offline mode

Cadence is an installable PWA. It starts without a connection, shows what this device has already loaded, and accepts
the everyday board edits offline. Those edits appear at once, are stored on the device, and are sent through the
normal REST API when the connection returns.

The server stays the single source of truth. Nothing here is a local-first database: an offline edit is a REST
request that waits its turn, and replaying it runs the same handler, permission checks, activity log, notifications
and webhooks as sending it live.

## What works offline

| Works offline (queued, optimistic)                                                                                                                                                 | Needs a connection (control disabled, "Needs a connection")                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Create, edit, move, complete/reopen and delete tasks                                                                                                                               | Attachments and cover uploads, Unsplash covers, duplicating tasks            |
| Subtasks and comments (create, edit, delete, reorder)                                                                                                                              | Search                                                                       |
| Labels and label assignment                                                                                                                                                        | Create or duplicate a project, create a workspace, ICS/Trello import, export |
| Task groups (create, rename, recolor, reorder, delete)                                                                                                                             | Members, invitations, roles                                                  |
| Saved views                                                                                                                                                                        | Webhooks, API tokens, calendar feed                                          |
| Project fields and themes, project reorder                                                                                                                                         | Account settings, sessions, sign-out, ToS acceptance                         |
| Reading every project you can see (its board, list, timeline, calendar and task panels, kept fresh in the background while online), and any dashboard opened on this device before | Notifications, activity feeds                                                |

Dashboards and My Tasks show edits made offline to tasks they already list. A task that newly qualifies for one of
them joins after the sync, and one edited out of a My Tasks filter stays until then.

## The pieces

- `src/web/lib/writes/`: one definition per write, made with `defineWrite`. This is the layer screens use.
- `src/web/lib/offline/`: the storage, the queue, the saved reads and the background refresh. `runtime.ts` starts all
  of it for the signed-in account; `OfflineProvider`, mounted by `AuthGuard`, renders the app once the saved reads are back.
- `src/web/components/sync/`: the sync badge, its notices, "Needs a connection" and sign-out.
- `src/web/lib/auth/` and `src/web/lib/pwa/`: the offline session, and the service worker, update prompt and install.
- On the server: `idempotency.ts` in `src/api/middleware/`, and `client-id.ts` and `position-conflict.ts` in `src/api/lib/`.
- `src/shared/constants/offline-sync.ts`: the header names and error codes both sides use.

One runtime runs at a time, for the signed-in account. Everything it starts is registered with its `Lifetime`
(`runtime-lifetime.ts`), so stopping it, even halfway through starting, undoes every step at once and nothing it began
can touch the next account's cache. Signing in as someone else stops the old runtime and empties the in-memory cache
before the new one starts.

## A write, start to finish

1. A screen calls a definition through `useWrite`. The definition changes every cached copy of the row at once, then
   hands its request to `sendWrites`.
2. Every write is stored in the `outbox` store first, with a fresh `Idempotency-Key`, and sent from there in the
   order it was made. So a write can never overtake an earlier one still in flight: an edit to a card made just after
   creating it reaches the server after the create, online or not. A new row can be edited, dragged or deleted at
   once; its writes wait behind its create.
3. **Online, nothing queued ahead** (except other writes being sent this way): `sendWrites` waits for that write's
   answer (`Outbox.send`). A reply → `sent`, and the definition reconciles the cache with it. An error reply
   (4xx, 5xx, 401, 429) → the write is removed, the definition undoes its own change and the outcome is `refused`. These writes
   don't count as "to sync" in the badge. The wait is capped at 3 s (`ANSWER_DEADLINE_MS`). On a network that is up
   but not answering (flaky Wi-Fi, where the browser still says online), the caller then gets `queued`, so "Saving…"
   never sticks. The write carries on in the background, shown in the badge, and a refusal arrives as a sync notice.
4. **Offline, queued writes ahead, the queue blocked, or no answer** (connection dropped, no answer within the 3 s
   deadline, request still running, reload or sign-out mid-send): `queued`. The optimistic change stays and nothing
   else happens. The write stays stored under the key it was sent with, so if it did reach the server the replay gets the
   stored reply instead of applying it twice.
5. The queue drains in the order the writes were made, one at a time, when the browser comes online, at start-up,
   and after each new write. The exception is a bulk action (`useBulkWrite`): its writes are stored in one transaction
   under a shared `batch` id and sent together, since they don't depend on each other; later writes wait for all of
   them. One tab drains at a time (Web Locks); the others follow its progress over a BroadcastChannel.
6. When the queue empties after replaying writes nobody was waiting on, every query is invalidated, so the screen
   picks up the server's view of them: positions, the next instance of a recurring task, assignee names.

Writes that come back `queued` replay under these rules:

| Server answer during a replay                                                        | What the queue does                                                                                                                              |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2xx                                                                                  | done, next write                                                                                                                                 |
| 409 `id_conflict` on a create                                                        | the create already landed: done                                                                                                                  |
| other 4xx (deleted task, no permission, invalid)                                     | dropped, reported as a toast (`SyncNotices`), next write                                                                                         |
| 409 `description_conflict`                                                           | dropped, reported with "Copy my version" so the text isn't lost                                                                                  |
| 409 `account_mismatch`                                                               | the browser is signed in to another account: keeps the write, and this tab ends its session for the old account                                  |
| 401                                                                                  | stops, keeps every write, sends the person to sign in; resumes after sign-in as the same account                                                 |
| 429                                                                                  | waits for `Retry-After`                                                                                                                          |
| 409 `idempotency_in_progress`                                                        | the first attempt is still running: retries in a second                                                                                          |
| no answer (including none within 20 s, `WRITE_TIMEOUT_MS`: the request is abandoned) | retries with backoff (2 s doubling to 60 s), and at once on the `online` event, under the same key                                               |
| 5xx                                                                                  | retries with backoff; after 5 in a row the write is **stuck** and the queue stops behind it until the person retries or discards it (sync badge) |

GETs wait for an active drain (`read-barrier.ts`), so a refetch can't show server state from before the person's
own queued writes. While the queue waits between retries, reads go through. A refetch then shows server state until
the drain lands. The barrier is always cleared when its account's runtime stops, and holds one read for at most 60 s.

A teammate's change found by the freshness poll goes through `remoteRefreshFor` (`src/web/lib/remote-refresh.ts`),
which holds the refetch until this device has no unsettled write, and drops a load that a local change overlapped.
A poll gives up after 20 s and a reload after 2 minutes, so one stalled request doesn't stop the next.
The poll reloads once more 3 s after its first answer and after each change it sees. The first covers a change made
between loading the page and that answer; the second covers two changes in the same second, which look alike.
A change the poll saw is asked for until it loads. These extra reloads are not: when one fails, it is dropped.

### Every write names its account

Each request carries `Cadence-Account` with the user id it was made for. Two tabs share one session cookie, so without
it a tab still showing account A could send A's queued edits as B after someone signs in as B in the other tab. The
server refuses the mismatch with 409 `account_mismatch` before anything runs, and with 503 when it can't look the
session up.

### Requests that don't go through the queue

Uploads, duplicating, invitations and the other online-only actions call `api.*` directly. They wait up to 5 s for
earlier edits to be sent first. Duplicating, calendar import and exports work from the server's copy, so they refuse
("Your earlier changes haven't been saved yet") while an edit is still waiting (`whenEditsAreSaved`).

## When the browser's storage fails

A tab's storage either works, or offline saving is off in that tab until it is reloaded. It is off when opening the
database and reading the queue fail or take more than 5 s at start-up, and when the queue can't be read or changed later.
The sync badge then says: "Offline saving is off in this tab. Anything saved earlier is still on this device."

- Online edits go straight to the server, each after the one before it is answered. Offline edits are refused with the reason.
- Just before each direct edit, its time is noted in localStorage (`sent-directly.ts`). Edits stored before that time
  could put an older value back, so a working queue that finds some holds them until the person sends or discards them.
  Without localStorage they are sent without asking; descriptions still have the server's conflict check.
- A connection closed by the browser or another tab is opened again by the next edit or sign-in. If that fails, offline
  saving is off.
- An edit that is slow to store counts as still being saved, with no time limit: it may yet be stored.

## Reads offline

- `persisted-queries.ts` is the allowlist of saved queries: workspaces, projects, tasks, comments, labels, saved views,
  task groups, members, dashboards, the ToS status and feature flags. Search, activity, notifications, webhooks,
  tokens, invitations and the calendar-feed status are never saved.
- The cache is saved at most once a second and on page hide, and only when a saved query changed. Every tab saves to
  the same record, so a save merges into it (`mergeSavedCache`, one IndexedDB transaction): the copy of a query that
  changed last wins, and queries only another tab loaded are kept. After two tabs edit offline, one tab's edit may not
  show after a reload until it is sent. Saved data is dropped after 14 days (per query), or when the app version changes,
  since a new build may read responses differently. The write queue is kept across versions, because the API stays
  compatible.
- Queries pause while offline (TanStack `networkMode: "online"`). A screen whose data was never loaded on this
  device shows `OfflineUnavailable` instead of a spinner.

## Background refresh

Opening a project while connected used to be the only way to have it offline. `prefetch.ts` loads every project the
person can see in the background, into the same queries the screens read, so the persister saves them as usual.

- **When:** 5 s after the runtime starts, every 15 minutes, and 5 s after the connection returns. Not with data saver
  on, not offline, and not while writes wait to sync. The server's copy lacks those writes, so loading it would hide
  them on screen; the pass is retried 30 s later.
- **What:** per workspace, the workspace, its members and its projects (skipped if loaded in the last 5 minutes). Per
  project: the project, members, task groups, labels, saved views, and the task list with `include=subtasks`. That
  list fills the board's query (without the subtasks) and each task's detail query, which is what the task panel
  shows. Details are kept for open tasks and the 10 most recently completed, which is what the Done column shows.
  Two projects load at a time.
- **Skipping unchanged projects:** each project's freshness (`GET /api/projects/:id/freshness`) is compared with the
  one stored at its last load (`prefetch:project:<id>` in the `kv` store). An unchanged project is skipped unless that
  load is over an hour old, because freshness doesn't see every edit (subtasks, labels, members).
- **Never over newer state:** a load is dropped if anything was changed on this device while it was in flight, through
  the queue or directly (`deviceChanges` in `src/web/lib/api/client-writes.ts`), because it may predate the edit. A task's detail newer than the load is kept, and nothing is
  written once the account's runtime has stopped. One project failing doesn't stop the others; going offline or
  losing the session ends the pass.
- Comments, activity, dashboards and My Tasks are not prefetched; they are still available offline once opened.
- Mutations use `networkMode: "always"`, so an online-only action fails at once with "You're offline — this needs a
  connection." (`OfflineError`), rather than pausing and firing whenever the connection returns.

## Session offline

`useSession` (`src/web/lib/auth/auth-client.ts`) returns Better Auth's answer whenever the server gives one. If the
server can't be reached (no network, a failed request, or no answer within 3 s), it uses the last session the server
confirmed. That copy is kept in localStorage without its token and trusted until the session's own expiry. The
cached copy only decides what the device shows. The cookie still authenticates every request, and the server
authorizes every replay.

## Sign-out deletes this device's data

Sign-out (and account deletion) needs a connection. If writes are still queued, the person confirms that they will be
deleted. After the server confirms the sign-out, the account's IndexedDB (saved reads and queued writes), the cached
session, the in-memory cache, unsent text in the task panel and the saved theme are deleted (`useSignOut` →
`forgetThisDevice`). Cadence is used on shared and work computers, so nothing is kept. If the queue can't be read,
the person is told that Cadence can't tell whether changes are waiting, and confirms before they are deleted.
Another open tab loses its storage at that moment and doesn't open it again by itself, which would make a new copy.
It does when the browser dropped the connection and edits are waiting.

## The server side of a safe replay

- **`Idempotency-Key`** (`src/api/middleware/idempotency.ts`): see [API § Idempotency-Key](../api/api.md#idempotency-key). Scoped per user and kept 30 days.
  A replay returns the first 2xx answer with `Idempotent-Replayed: true`, and doesn't re-run the handler, its side
  effects or the PAT audit. A `no-store` answer (a new secret or token) is never kept: its retry gets 409
  `idempotency_not_replayable`.
- **Client ids:** task, subtask, comment, task group, label and saved-view creates accept an `id` (uuid), so
  something created offline can be edited offline before it reaches the server.
- **Positions:** a move or reorder to a position that is already taken lands next to it instead of failing
  (`writeClientPosition` with `nextSiblingPosition` as its sibling lookup, in `src/api/lib/position-conflict.ts`).
- **Description compare-and-set:** `descriptionBase` on PATCH /api/tasks/:id refuses to overwrite a description
  someone else changed meanwhile. The web client sends the text the editor was opened with (the draft's
  `base`), online and offline alike.
- **Freshness counts:** the freshness endpoints report row counts as well as `MAX(updatedAt)`, so other clients
  notice deletes.

## One-way doors

- The stored write format (`QueuedWrite`, `v: 1`, in `perform-write.ts`). Rows written by an older build are replayed
  by a newer one, so fields are add-only.
- The `Idempotency-Key` semantics and the `idempotency_key` table, and the client `id` and `descriptionBase` request
  fields. These are public API: PAT clients may rely on them.
- The `Cadence-Account` header and the `account_mismatch` code, for the same reason.
- Webhooks for replayed writes fire when the write reaches the server, timestamped then.

## Making another write offline-capable

1. Make sure the endpoint is safe to replay: client id on creates, no client-computed value that can collide.
2. Add its request and reply types to `src/web/lib/writes/endpoints.ts`.
3. Define it with `defineWrite` in `src/web/lib/writes/`, beside the other writes of that entity:
   - `request`: the REST call, with a label the person will recognise in the sync badge (`Move “Fix login”`).
   - `apply`: change **every** cached copy a screen can be rebuilt from, and return an `undo` that reverses only this
     change. Offline, the cache is the only copy until the queue syncs, and restoring a whole snapshot would lose edits
     made since. `cached-rows.ts` has the helpers; tasks go through `task-copies.ts`. If the server changes more than
     the request says, mirror that too: completing a task also moves it to the done column, by the rule the server uses.
   - `settle`: reconcile with the reply. It runs only for `sent`.
   - `stale`: the queries to refetch afterwards, for what the cache can't work out.
   - `refused`: what to tell the person when the server says no.
   - `texts`: the length limit of each text field a person types, from `text-limits.ts`. Longer text is refused before
     anything changes or is queued, so it stays on screen. Queued, it would be refused only at the next sync, when the
     screen no longer has it.
4. Call it with `useWrite` or, for the same change to many independent rows, `useBulkWrite`.

Two lint rules hold this together. `local/no-direct-send-write` allows `sendWrite` only inside `src/web/lib/writes/`.
`local/no-direct-api-write` refuses `api.post` and friends outside the modules listed in `ONLINE_ONLY_WRITES`
(`eslint.config.js`), because a write sent directly can overtake a queued one. Add a module there only if its action
can't work offline.

## Checking it

- Unit: `src/web/lib/offline/*.test.ts` (queue rules against fake-indexeddb, `sendWrite` through the real runtime,
  the allowlist) and `src/web/lib/auth/auth-client.test.ts`.
- The service worker exists only in production builds. Test offline behaviour with `bun run build`, then
  `bunx wrangler dev`, then DevTools → Network → Offline. Never test it against the Vite dev server.
- iPhone: check on a real device before shipping (pwa-starter CONTRACT §7b). Headless Chromium can't show iOS
  storage or install behaviour.
