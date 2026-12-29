import {
  ACCOUNT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_TTL_DAYS,
  IDEMPOTENT_REPLAYED_HEADER,
  WRITE_ERROR_CODES,
} from "../../shared/constants/offline-sync";

export const API_INTRODUCTION = `Every address starts with \`/api\`. Bodies and replies are JSON unless an endpoint says otherwise. A field is always there in a reply, and required in a request, unless it is marked optional.

\`\`\`bash
curl https://cadence.example.com/api/projects/660e8400-e29b-41d4-a716-446655440000/tasks \\
  -H "Authorization: Bearer cdn_pat_..." \\
  -H "Content-Type: application/json" \\
  -d '{"taskGroupId": "550e8400-e29b-41d4-a716-446655440000", "title": "Write the launch post"}'
\`\`\`

## Signing in

Most endpoints accept either of two credentials:

- **A session**: the cookie a browser gets by signing in. It can do everything its user can.
- **An API token**: \`Authorization: Bearer cdn_pat_...\`, for scripts and integrations. It acts as the person who created it, in one workspace. If a request carries both, only the token counts.

Some endpoints accept a session only, because a token must not be able to get hold of another credential or join a workspace.

Three things decide what a token may do, and all of them must allow a request:

1. **Its owner's role.** A token never allows more than its owner may do.
2. **Its scopes.** \`read:*\` includes every \`:read\` scope and \`write:*\` every \`:write\` scope. Neither includes the other, and neither includes \`project:delete\` or \`task:delete\`.
3. **Its limits.** It works in its own workspace only and, if it is limited to selected projects, in those only.

## When access is refused

| Why | Answer |
| --- | --- |
| No credential, or one that has expired or been revoked | \`401\` |
| The token lacks a scope | \`403\` with \`Insufficient scope: requires <scope>\` |
| The person's role doesn't allow it, or the address names a workspace or project outside the token's limits | \`403\`, usually with just \`Forbidden\`. The answer doesn't say which. |
| A list has rows outside the token's limits, or in projects the person can't open | No error: those rows are left out |
| A file, notification or saved view that the caller may not see | \`404\`, as if it didn't exist |

## Errors

An error is JSON with \`error\`, a message for people, and \`requestId\`. Some also have a \`code\` for programs to test. When a body or query doesn't fit its description, the answer is \`400\` with \`error\` set to \`Validation failed\` and a list of \`details\` instead of \`requestId\`.

Each endpoint lists its own errors. These can come from any of them:

| Status | When |
| --- | --- |
| \`400\` | The body isn't valid JSON |
| \`404\` | There is no such endpoint |
| \`500\` | Something failed on the server |

Every reply has an \`X-Request-Id\` header. Quote it when you report a problem. If you send that header yourself, your value is used.

## Rate limits

An endpoint with a rate limit says so. The limit counts each token, or each signed-in person, separately unless the endpoint says otherwise. Replies carry \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\` and \`X-RateLimit-Reset\` (Unix time in seconds). Over the limit, the answer is \`429\` with a \`Retry-After\` header.

## Retrying a write

Send \`${IDEMPOTENCY_KEY_HEADER}\` with a \`POST\`, \`PUT\`, \`PATCH\` or \`DELETE\` to make it safe to repeat. Use a new key for each write: 1 to 255 letters, digits, \`_\` or \`-\`. If the first attempt succeeded, repeating the identical request returns the stored reply with \`${IDEMPOTENT_REPLAYED_HEADER}: true\` and does nothing again. Keys are kept for ${IDEMPOTENCY_TTL_DAYS} days and belong to the person, not the token.

Only successful JSON replies of up to 1 MB are stored. After any other reply, repeating the request runs it again.

| Status | \`code\` | When |
| --- | --- | --- |
| \`400\` | | The key has other characters or is too long |
| \`409\` | \`${WRITE_ERROR_CODES.idempotencyInProgress}\` | The first request is still running. Try again after \`Retry-After\` seconds. |
| \`409\` | \`${WRITE_ERROR_CODES.idempotencyNotReplayable}\` | The first request succeeded, but its reply held a secret and wasn't kept |
| \`422\` | \`${WRITE_ERROR_CODES.idempotencyMismatch}\` | The key was used for a different address or body |

## Naming the account

A client that several people use in turn can send \`${ACCOUNT_HEADER}\` with a user ID. The request then runs only as that person.

| Status | \`code\` | When |
| --- | --- | --- |
| \`409\` | \`${WRITE_ERROR_CODES.accountMismatch}\` | The credential belongs to someone else. Nothing was done. |
| \`503\` | | The session couldn't be looked up. Try again. |

## Endpoints that aren't listed

- \`GET /api/health\` needs no sign-in. It answers \`200\` with \`{"ok": true, "db": "healthy"}\`, or \`503\` with \`ok\` false, \`db\` \`unhealthy\` and an \`error\`.
- \`GET /api/openapi.json\` is this description for programs, and \`GET /api/docs\` shows it in a browser.

### \`POST /api/auth/**\` and \`GET /api/auth/**\`

[Better Auth](https://www.better-auth.com/docs) handles accounts and sessions. Among its endpoints:

- \`POST /api/auth/sign-up/email\`, \`POST /api/auth/sign-in/email\` and \`POST /api/auth/sign-out\`
- \`GET /api/auth/get-session\`: the current session
- \`POST /api/auth/request-password-reset\`, \`POST /api/auth/reset-password\` and \`POST /api/auth/change-password\`
- \`GET /api/auth/list-sessions\`, \`POST /api/auth/revoke-session\` and \`POST /api/auth/revoke-other-sessions\`
- \`POST /api/auth/delete-user\`

Each IP address may make 30 of these requests per minute. Within that, it may sign in 10 times, sign up 5 times and ask for 3 password resets.`;
