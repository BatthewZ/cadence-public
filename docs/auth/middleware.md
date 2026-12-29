# Auth Middleware

Two middleware, with different jobs:

- **`authSessionMiddleware`** (`src/api/middleware/auth.ts`) runs on every `/api/*` request. It works out who is calling, from
  an API token or the session cookie, and sets `user`, `session` and `apiToken` on the context. It lets anonymous
  requests through, because some routes are public. It refuses only a bad token (`401`) and a request that names
  another account, or whose session can't be looked up ([`Cadence-Account`](../api/api.md#cadence-account)).
- **`requireAuth`** (`src/api/middleware/require-auth.ts`) is mounted per route and answers `401` without a user.

Who may do what, once they are known, is decided by the guards in `src/api/middleware/authorize.ts`. See
[Authorization](./authorization.md) for the rules and [API Middleware](../api/middleware.md) for the whole stack.
