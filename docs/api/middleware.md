# Middleware

## Middleware Stack

Middleware is applied to all `/api/*` routes **in this exact order**. Order matters because each middleware depends on the context set by previous ones.

```
Request
  |
  v
1. requestIdMiddleware     -- assigns a unique request ID
  |
  v
2. requestLogger           -- logs method, path, status, duration, requestId
  |
  v
3. telemetryMiddleware     -- creates a TelemetrySink, tracks http_request events
  |
  v
4. securityHeadersMiddleware -- sets security response headers
  |
  v
5. DB singleton            -- creates a single Drizzle DB instance per request
  |
  v
6. CORS                    -- validates origin, sets CORS headers
  |
  v
7. authSessionMiddleware   -- resolves PAT (Bearer) OR cookie session, sets user/session/apiToken
  |
  v
8. idempotency             -- replays a stored response for a repeated Idempotency-Key
  |
  v
9. auditPatMutations       -- writes one audit_log row per successful PAT-attributed mutation
  |
  v
Route-level middleware + Route Handler (or 404 catch-all)
  |
  v
Response
```

This is registered in `src/api/index.ts`:

```ts
app.use("/api/*", requestIdMiddleware);
app.use("/api/*", requestLogger);
app.use("/api/*", telemetryMiddleware);
app.use("/api/*", securityHeadersMiddleware);
app.use("/api/*", async (c, next) => { c.set("db", createDb(c.env.DB)); await next(); });
app.use("/api/*", cors({ ... }));
app.use("/api/*", authSessionMiddleware);
app.use("/api/*", idempotency);
app.use("/api/*", auditPatMutations);
app.route("/api", routes);
```

**Registration order is dispatch order.** Hono composes matched handlers in the order they were registered, so a route registered _before_ a middleware never runs that middleware. `/api/docs`, `/api/docs/webhooks`, and `/api/health` are registered between the CORS line and the auth-session line and answer without calling `next()` -- which is why they are reachable without a session. Everything mounted by `app.route("/api", routes)`, including the generated `/api/openapi.json`, is registered after the full stack and therefore runs all of it.

---

## Middleware Details

### 1. Request ID (`src/api/middleware/request-id.ts`)

Assigns a unique identifier to every request. If the incoming request has an `x-request-id` header, that value is reused. Otherwise, a new UUID is generated via `crypto.randomUUID()`.

The request ID is:

- Stored in the Hono context as `requestId` (available via `c.get("requestId")`).
- Set as the `X-Request-Id` response header.
- Included in error responses (see [Error Handling](./error-handling.md)).

```ts
export const requestIdMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.req.header("x-request-id") || crypto.randomUUID();
  c.set("requestId", requestId);
  await next();
  c.header("X-Request-Id", requestId);
});
```

### 2. Request Logger (`src/api/middleware/logger.ts`)

Writes one JSON line per request after the response is generated: `method`, `path`, `status`, `duration`, `requestId`,
`ip` and the first 128 characters of `userAgent`, under `level: "info"` and `message: "Request handled"`.

The path is safe to log: `loggablePath` replaces credentials that travel in a URL (calendar feed addresses, invitation
links, password-reset links) with `:token`, and masks email addresses. See
[Error Handling § Logging](./error-handling.md#logging).

### 3. Telemetry (`src/api/middleware/telemetry.ts`)

Creates a `TelemetrySink` from the environment bindings and stores it in the Hono context as `c.get("telemetry")`. After the response is generated, tracks an `http_request` event with method, path, status code, duration, request ID, user ID, and workspace ID.

The sink is also used by downstream systems (webhook delivery, scheduled tasks) to track their own events.

**Context set:**

| Key         | Type                         | Value                                                  |
| ----------- | ---------------------------- | ------------------------------------------------------ |
| `telemetry` | `TelemetrySink \| undefined` | Telemetry sink instance (see **Sink selection** below) |

**Sink selection** (via `createTelemetrySink` in `src/api/lib/telemetry/index.ts`):

| Condition                   | Sink                                                          |
| --------------------------- | ------------------------------------------------------------- |
| `TELEMETRY_SINK=noop`       | `NoopSink` — silently discards all events                     |
| `TELEMETRY_SINK=console`    | `ConsoleSink` — writes structured JSON to `console.log`       |
| `ANALYTICS` binding present | `AnalyticsEngineSink` — writes to Cloudflare Analytics Engine |
| Fallback                    | `ConsoleSink`                                                 |

### 4. Security Headers (`src/api/middleware/security-headers.ts`)

Sets security-related response headers on all API responses. These headers are applied **after** `await next()`, so they are set on the final response.

| Header                    | Value                                      | Purpose                                                   |
| ------------------------- | ------------------------------------------ | --------------------------------------------------------- |
| `X-Content-Type-Options`  | `nosniff`                                  | Prevents MIME-type sniffing.                              |
| `X-Frame-Options`         | `DENY`                                     | Prevents the page from being embedded in iframes.         |
| `Referrer-Policy`         | `strict-origin-when-cross-origin`          | Limits referrer information sent with requests.           |
| `Permissions-Policy`      | `camera=(), microphone=(), geolocation=()` | Disables camera, microphone, and geolocation APIs.        |
| `X-XSS-Protection`        | `0`                                        | Disables the legacy XSS filter (modern CSP is preferred). |
| `Content-Security-Policy` | See below                                  | Controls which resources can be loaded.                   |

The policies are in the same file. The API default allows only this origin, plus cover photos from `images.unsplash.com`. `/api/docs` and `/api/openapi.json` get a looser one, so the interactive reference can load its scripts and fonts.

### 5. DB Singleton (inline in `src/api/index.ts`)

Creates a single Drizzle ORM instance per request and stores it in the Hono context as `c.get("db")`. All downstream middleware and handlers use this shared instance instead of calling `createDb(c.env.DB)` themselves, avoiding 3-5 duplicate Drizzle wrapper constructions per request.

```ts
app.use("/api/*", async (c, next) => {
  c.set("db", createDb(c.env.DB));
  await next();
});
```

**Context set:**

| Key  | Type                       | Value                                        |
| ---- | -------------------------- | -------------------------------------------- |
| `db` | `Database` (from `src/db`) | Drizzle ORM instance wrapping the D1 binding |

### 6. CORS

CORS is configured using Hono's built-in `cors()` middleware. See [CORS](./cors.md) for full details.

### 7. Auth Session (`src/api/middleware/auth.ts`)

Resolves the authenticated identity for every request. Two paths are supported, evaluated in priority order:

1. **Personal Access Token** — if the request carries `Authorization: Bearer cdn_pat_…`, the middleware calls `verifyToken()` from [`src/api/lib/api-tokens.ts`](../../src/api/lib/api-tokens.ts). On success it sets `c.set("user", result.user)`, `c.set("session", null)`, `c.set("apiToken", result.token)`, pre-caches `c.set("workspaceMembership", result.workspaceMembership)` to spare a downstream DB lookup, and schedules a fire-and-forget `bumpLastUsedAt()` via `deferWork()` so the request itself never blocks on the write. On failure (malformed, unknown, expired, revoked) the middleware returns `401 Invalid API token` **immediately** — it does **not** fall through to the cookie path. Falling through would let an attacker present a stale PAT and silently ride a victim's cookie session (a downgrade attack).
2. **Cookie session** — if no Bearer token is present, the middleware extracts the Better Auth session from cookies. Sets `c.get("user")` and `c.get("session")` -- either with valid session data or `null`. Does not block unauthenticated requests. See the [Auth documentation](../auth/auth.md) for details.

**Context set:**

| Key                   | Type                           | Value                                                                           |
| --------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `user`                | `User \| null`                 | The authenticated user (same shape for cookie and PAT branches)                 |
| `session`             | `Session \| null`              | The session record on the cookie branch; `null` on the PAT branch               |
| `apiToken`            | `ApiToken \| null`             | The verified PAT row on the PAT branch; `null` on the cookie branch             |
| `workspaceMembership` | optional pre-cached membership | Pre-populated on the PAT branch because the token already encodes the workspace |

Downstream middleware can branch on `c.get("apiToken")` to apply PAT-specific behavior:

- The authorization guards check the token's workspace, project list and scopes. See [Authorization](../auth/authorization.md#what-an-api-token-may-do).
- `rejectPatAuth(message?)` refuses PAT callers outright on surfaces that must stay human-only.
- Rate-limit key resolution (`defaultRateLimitKey`) prefers `pat:<tokenId>` over `user:<userId>` over IP, so a machine client gets its own bucket rather than sharing one with everything behind its egress IP. Every limiter passes its own `max`, so what a PAT changes is the bucket, not the quota. See [Rate Limiting](./rate-limiting.md) for the per-route table and [API Tokens § Rate Limits](./api-tokens.md#rate-limits).
- Activity attribution captures `c.get("apiToken")?.id` so mutations made via a PAT render as `"Jane (via Slackbot)"` in the feed.
- `auditPatMutations` (step 8 above) records every successful PAT-attributed mutation in the `audit_log` table.

**`Cadence-Account`.** When a request carries this header, it runs only if the authenticated user has that id; otherwise
the answer is `409` with `code: "account_mismatch"`. If the session lookup itself fails, a request with the header gets
`503` (on any route) and one without it carries on as signed out. See [API § Cadence-Account](./api.md#cadence-account).

**Early exit optimization:** When neither a `cookie` header nor an `authorization` header is present on the request, the middleware sets all context values to `null` and skips both the PAT lookup and the `getSession()` DB call. This avoids unnecessary database round-trips for unauthenticated preflight and public requests.

For the full PAT model — format, scopes, project scoping, expiry, rotation, revocation, and security best practices — see [API Tokens](./api-tokens.md).

### 8. Idempotency (`src/api/middleware/idempotency.ts`)

Applies only to `POST`/`PUT`/`PATCH`/`DELETE` requests that carry an `Idempotency-Key` header and an authenticated user, outside `/api/auth/*`; everything else passes through untouched. It claims the `(user, key)` row in `idempotency_key` before the handler runs and, for a repeat of a completed request, returns the stored response without calling `next()`. A `no-store` response is never stored; a retry of it gets `409`. Mounted after `authSessionMiddleware` (it needs `user`) and before `auditPatMutations`, so a replay writes no second audit row. The fingerprint reads a clone of the raw request, so handlers' own `c.req.json()` / `c.req.parseBody()` (multipart included) are unaffected. Semantics and status codes: [API § Idempotency-Key](./api.md#idempotency-key).

### 9. PAT Audit Ledger (`src/api/middleware/audit-pat.ts`)

Writes one `audit_log` row per **successful, PAT-attributed mutation**, so a workspace owner can answer "what did this integration change?" without trawling request logs. It runs `await next()` first and inspects the finished response, which is why it is mounted after `authSessionMiddleware` (it needs `c.get("apiToken")`) and before `app.route("/api", routes)` (it must wrap every route handler).

A row is written only when all of the following hold:

| Condition                                     | Why                                                                              |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `c.get("apiToken")` is set                    | Cookie traffic is out of scope — the ledger exists to attribute machine clients. |
| Method is `POST`, `PUT`, `PATCH`, or `DELETE` | Reads are high-volume telemetry, not security-audit material.                    |
| Response status is `2xx`                      | A rejected request changed nothing and would only add noise.                     |

The insert itself is handed to `recordPatAuditLog()` in `src/api/lib/audit-log.ts`, which writes through `deferWork` — the response is never blocked by the ledger, and a failed insert is logged and dropped rather than turned into an API error.

The `(resourceType, resourceId, action)` triple is derived from the matched Hono route pattern (`routePath(c, -1)`) plus the resolved route params, so handlers need no cooperation: `/collection/:id` yields a method-derived action on that collection, `/collection/:id/verb` yields the verb, and `/collection/:id/subcollection` yields a create on the child collection. Remaining route params are kept as metadata for context. Routes that fit none of these shapes record `resourceType: "unknown"` rather than throwing. `deriveAuditFields()` is exported so this mapping is unit-tested without standing up Hono.

This middleware is not the only writer to `audit_log`: the workspace export handler records its own row for a _read_, because a full-workspace download is exactly the event an operator must be able to reconstruct later. Both writers share one insert path. The ledger itself — table shape, what it captures, and how it complements the user-facing activity feed — is described in [API Tokens § Activity Attribution](./api-tokens.md#activity-attribution).

---

## Route-Level Middleware

### `cacheControl(maxAge)` (`src/api/middleware/cache-control.ts`)

Adds a `Cache-Control: private, max-age=<seconds>` header to successful GET responses. Applied at the **route level** to individual GET endpoints whose data is reasonably stable.

- Only applies to `GET` requests with a `2xx` status code.
- Uses the `private` directive because all API endpoints sit behind authentication -- responses must never be stored in shared (CDN/proxy) caches.
- Do **not** apply to volatile data (notifications, activity feeds, dashboard stats) or write endpoints.

**Usage:**

```ts
import { cacheControl } from "../../middleware/cache-control";

app.get(
  "/projects/:projectId",
  requireAuth,
  requireAccess("project"),
  cacheControl(300),
  getProject
);
```

**Current usage:** none. No route mounts `cacheControl()` today. The handlers that do send caching headers set them inline, each with a value specific to that response: the public config endpoint and the ICS calendar feed use `private, max-age=300`, and the workspace/project freshness endpoints use `public, s-maxage=2`. The middleware stays available (and tested) for GET endpoints where a plain per-route TTL is the right answer — prefer it over hand-writing the header.

### `noStoreCacheControl()` (`src/api/middleware/cache-control.ts`)

The inverse of `cacheControl(maxAge)`: sets `Cache-Control: no-store` and `Pragma: no-cache` on every response from the route, regardless of method or status. Mounted on every route that returns a secret or its metadata: API token management, the calendar feed address, and webhook replies that carry a signing secret. It also tells the idempotency middleware never to store the reply, so a one-time secret isn't kept in the database. `cacheControl()` is opt-in caching; this is opt-in lockdown.

---

## Authorization Middleware

Applied per route, from `src/api/middleware/require-auth.ts` and `src/api/middleware/authorize.ts`. This section says
how to mount the guards. [Authorization](../auth/authorization.md) explains what they decide and why.

| Guard                               | Lets through                                                                        | Sets on the context               |
| ----------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------- |
| `requireAuth`                       | any signed-in person or valid token                                                 |                                   |
| `requireWorkspaceMember()`          | members of `:workspaceId`                                                           | `workspaceMembership`             |
| `requireWorkspaceRole(...roles)`    | members of `:workspaceId` with one of the roles                                     | `workspaceMembership`             |
| `requireAccess(resource, ...roles)` | people with a role in the project that owns the resource; any role if none is named | `projectAccess`, `currentProject` |
| `requireProjectCreation()`          | people allowed to create projects in the workspace                                  | `workspaceMembership`             |

`resource` is `"project"`, `"task"`, `"subtask"`, `"comment"` or `"taskGroup"`, and the id is read from the matching
parameter (`:projectId`, `:taskId`, and so on). The workspace guards also check an API token's workspace, and
`requireAccess` its workspace and project list. `requireProjectCreation` checks neither, so mount it after one of them. They answer `401` without a user, `404` when a project resource doesn't exist, and
`403` otherwise.

```ts
middleware: [requireAuth, requireAccess("task")],                      // anyone who can open the project
middleware: [requireAuth, requireAccess("task", "admin", "member")],   // people who may edit
middleware: [requireAuth, requireAccess("project", "admin"), requireProjectCreation()],
```

Handlers read the result with `currentProjectAccess(c)` and `currentWorkspaceMembership(c)` from `src/api/lib/access.ts`,
which throw if the guard that sets it isn't mounted.

### Order Within a Route

Route files mount the scope middleware with `app.use(path, …)` above their routes, so it runs first:

```
[global stack]
  -> requireReadScopeForResource / requireWriteScopeForResource
  -> requireAuth
  -> rejectPatAuth                               (only where tokens are never allowed)
  -> requireWorkspaceRole / requireAccess
  -> requireProjectCreation
  -> rateLimit(...)
  -> body and query validation
  -> handler
```

- **Role before policy.** On the duplicate route, `requireAccess` finds the workspace whose policy
  `requireProjectCreation` reads. Mounted the other way round, it throws.
- **Role before rate limit.** A caller who is refused can't use up the limit.
- **Role before validation.** A caller without access gets `403` or `404`, never details about the body.

## PAT Scope Middleware

These middleware are **no-ops for cookie-authenticated requests** — they return early when `c.get("apiToken")` is null, so human sessions behave exactly as they did before scopes existed. They supply the token half of `min(token scopes, user role)`; the role half stays with the guards above.

Unlike the authorization guards, the 403 message here names the missing scope. That is deliberate: the caller has already proven possession of a token, and an integration developer needs to know which scope to request. See [API Tokens § Scopes Reference](./api-tokens.md#scopes-reference) for the grammar and the full scope table.

### `requireTokenScope(scope)` (`src/api/middleware/authorize.ts`)

Requires one named scope, whatever the method. Use it where a route's requirement does not follow from its verb.

| Status | Body                                                                      | Condition                           |
| ------ | ------------------------------------------------------------------------- | ----------------------------------- |
| 403    | `{ "error": "Insufficient scope: requires <scope>", "requestId": "..." }` | PAT present and `scope` not granted |

### `requireReadScopeForResource(resource)` / `requireWriteScopeForResource({ resource, allowDelete })`

Method-driven versions of the same check, mounted once per resource path at the top of a domain's route file so individual handlers never repeat scope wiring:

| Method                 | `requireReadScopeForResource` | `requireWriteScopeForResource`                                                      |
| ---------------------- | ----------------------------- | ----------------------------------------------------------------------------------- |
| `GET`, `HEAD`          | requires `<resource>:read`    | no check                                                                            |
| `OPTIONS`              | no check                      | no check                                                                            |
| `POST`, `PUT`, `PATCH` | no check                      | requires `<resource>:write`                                                         |
| `DELETE`               | no check                      | requires `<resource>:delete` when `allowDelete: true`, otherwise `<resource>:write` |

The two are mounted together so reads and writes are gated symmetrically:

```ts
const taskReadScope = requireReadScopeForResource("task");
const taskWriteScope = requireWriteScopeForResource({ resource: "task", allowDelete: true });

app.use("/projects/:projectId/tasks", taskReadScope, taskWriteScope);
app.use("/tasks/:taskId", taskReadScope, taskWriteScope);
```

`allowDelete` is set at the mount rather than baked into the middleware because only some resources define a separate `<resource>:delete` scope; the scope table in [API Tokens](./api-tokens.md#scopes-reference) is the authority on which.

### `rejectPatAuth(message?)` (`src/api/middleware/authorize.ts`)

Refuses any request that arrived with a PAT, with a uniform 403. Mount it on surfaces that must never be reachable by machine credentials — the rule being that a machine credential must not be able to obtain a second credential. Current mounts: the PAT management routes themselves, calendar-feed token minting, and the invitation link / listing / accept routes.

Because the policy is one rule but the credential differs per mount, the message is a parameter: a caller refused on an invitation route is told `"API tokens cannot accept invitations"`, not something about token management. Mount it directly after `requireAuth`, before any other middleware consults the request.

| Status | Body                                           | Condition             |
| ------ | ---------------------------------------------- | --------------------- |
| 403    | `{ "error": "<message>", "requestId": "..." }` | Request carries a PAT |

---

## PAT Enforcement Inside Handlers

Middleware alone cannot enforce the whole PAT policy, for two reasons:

1. **Workspace-level routes see no project.** `requireWorkspaceMember()` / `requireWorkspaceRole()` know only the `:workspaceId`, yet the handlers behind them read across every project in the workspace (search, dashboards, activity, labels, the workspace task-group list, webhooks).
2. **Some routes have no workspace or project in the URL at all.** The notification feed is keyed by user, so no workspace guard can be mounted on it.

`src/api/middleware/authorize.ts` therefore exports the same policy in shapes a handler can use:

| Export                                            | Use when                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `visibleProjectsFilter(c, projectIdColumn)`       | A list covers several projects behind a workspace guard. Keeps the projects the person can open **and** the token may reach. |
| `tokenProjectScopeFilter(c, projectIdColumn)`     | Only the token's project list matters. Project half only: needs a workspace guard or the filter below.                       |
| `tokenWorkspaceScopeFilter(c, workspaceIdColumn)` | The route has no workspace guard, so the token's workspace has to be part of the query.                                      |
| `enforceTokenProjectBinding(c, project)`          | The handler found the project itself. Call it after the person's own access check and return the response if there is one.   |
| `enforceTokenWorkspaceWideAccess(c)`              | The operation has no honest partial form. Refuses tokens limited to selected projects.                                       |
| `tokenAllowsProject(token, project)`              | The bare rule, without a request.                                                                                            |

The filters return `undefined` when there is nothing to restrict, which Drizzle leaves out of `and(...)`. An empty
project list matches no rows. [Authorization § Reach has two halves](../auth/authorization.md#reach-has-two-halves) says how to choose.
