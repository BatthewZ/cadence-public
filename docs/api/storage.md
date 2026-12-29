# File Storage (R2)

## Overview

The file storage service (`src/api/lib/storage.ts`) provides an abstraction over Cloudflare R2 for storing and retrieving binary objects (images, documents, etc.). Upload endpoints return 503 when the R2 binding is not configured.

Fields, limits and replies of each endpoint are in [Endpoints](./endpoints.md). Allowed types and sizes are in
`src/shared/schemas/upload.ts` (avatars and covers) and `src/shared/schemas/attachment.ts`.

## Replacing a file

R2 and the database can't share a transaction, so the order matters: store the new object, then write its rows, then
delete the old object. If a step fails, the new object is removed and the old file still works. Failing to delete the
old one is logged and doesn't fail the request.

A cover is either an upload or an Unsplash photo. Every write sets both columns, through `src/api/lib/cover-image.ts`.

## Who may read or delete a file

### `GET /api/uploads/:purpose/:userId/:filename`

Serves a stored file. Requires authentication, and — for every purpose except `avatar` — authorization against the resource that owns the object, using the same permission rules as the rest of the API. Knowing the URL is never sufficient on its own. Rate-limited to 100 requests per minute.

| Purpose           | Who may read it                                                                                                                 | How it is resolved                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `task-attachment` | Anyone with access to the owning task's project (`admin`, `member` or `viewer`, including workspace owners/admins by elevation) | `upload.key` → `task_attachment` → `task` → `resolveAccess` |
| `task-cover`      | Same as above                                                                                                                   | `task.cover_image_key` → `resolveAccess`                    |
| `project-cover`   | Anyone with access to the project                                                                                               | `project.cover_image_key` → `resolveAccess`                 |
| `avatar`          | Any signed-in user                                                                                                              | Not object-authorized by design — see below                 |
| anything else     | Nobody                                                                                                                          | Unenumerated purposes fail closed                           |

Cover ownership is resolved from the row that references the key, which only works as authorization because **no client can choose what its own row claims**. Covers are set exclusively through the dedicated cover endpoints (`PUT /api/projects/:projectId/cover`, `PUT /api/tasks/:taskId/cover`, and their Unsplash counterparts), which write a key the server has just generated for the caller's own upload.

`coverImageKey` is therefore **not accepted** by `PATCH /api/projects/:projectId` or `PATCH /api/tasks/:taskId`. It is absent from `updateProjectSchema` / `updateTaskSchema` (`src/shared/schemas/project.ts`, `src/shared/schemas/task.ts`) and from both handlers' update objects. Both schemas are non-strict, so a payload that still sends the field gets **200 with the field ignored** — it is not rejected with a 400, and the stored cover is unchanged. Clients that need to change a cover must call the cover endpoints. (Every other path that touches the column — project/task duplicate, workspace import, recurring-instance spawn, and cover delete — writes `null`. `coverImagePosition`, a 0–100 framing offset with no authorization meaning, remains PATCHable.)

The uploader tie-break stands behind that invariant as its enforcement: if two rows ever claim the same object, the tie is broken by the object's uploader (`upload.userId`, which no API can rewrite) — the owner is the claiming row the uploader can actually reach, since they uploaded the cover to it. A single uncontested claim is honoured without consulting the uploader, so a cover keeps working after its uploader leaves the workspace. If the uploader can reach several claims, or none, the key is ambiguous and nobody is served.

Avatars are deliberately different: an avatar is written to `user.image` and already embedded in every payload that names a person (member rosters, comment authors, assignees, activity actors), so the URL is disclosed to anyone entitled to see that person and re-checking it per `<img>` would buy nothing. They remain behind authentication, so they are visible to signed-in users only.

**API-token callers.** Requests authenticated with a Personal Access Token need the `attachment:read` scope to download a file, and `attachment:write` to upload or delete one — including for `purpose = "avatar"`, since a machine credential asking for file bytes should have to say it wants file access whichever bucket they sit in. (There is no `attachment:delete` in the v1 scope grammar, so `DELETE` falls under `attachment:write`.) Human, cookie-authenticated requests are unaffected: the scope middleware no-ops without a token, so avatars stay readable by any signed-in user.

On top of the scope check, a PAT gets the same object-level check as a human plus the token's own narrowing: a token bound to another workspace, or restricted to a `selected` project list that does not include the owning project, is refused even when its human owner has access. See [API Tokens](./api-tokens.md) for the scope grammar and project scoping.

Cache directives follow the same split. Private purposes are served with `Cache-Control: private, max-age=31536000, immutable` — the browser still caches the object for a year (keys are UUID-based and never rewritten) but shared caches and proxies must not store a per-user-authorized response. Avatars keep `Cache-Control: public, max-age=31536000, immutable`.

For `task-attachment` uploads with non-image content types, sets `Content-Disposition: attachment` to force download and prevent browser execution of potentially unsafe files.

The 404-not-403 on the unauthorized case is deliberate. These URLs are unguessable capabilities rather than addressable ids, so a 403 would confirm "this object exists and belongs to someone else" to anyone holding a URL that leaked through a browser history, referrer header or log line. The uniform 404 gives back exactly one bit — "this URL works" or "it does not" — matching the [calendar feed](./endpoints.md) handler's treatment of its token URLs.

### `DELETE /api/uploads/:id`

Only the person who uploaded a file can delete it. A token also needs `attachment:write` and must be able to reach the
task or project the file belongs to, or it gets `403`. A file whose task or project is gone can't be deleted with a
token. Avatars belong to no project, so only the uploader check applies.

## Environment

The R2 bucket binding must be configured in `wrangler.toml`:

```toml
[[r2_buckets]]
binding = "STORAGE"
bucket_name = "your-bucket-name"
```

The `STORAGE` binding is typed as `R2Bucket` in `src/api/env.ts` (`AppBindings.STORAGE`). When the binding is absent, all upload endpoints return 503.
