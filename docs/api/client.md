# Frontend API Client

`api` in `src/web/lib/api/client.ts` is a typed wrapper around `fetch`, for reads and for actions that need a connection.

**Don't use it for a change that can be made offline.** Those are defined with `defineWrite` and called through
`useWrite` ([Offline mode](../architecture/offline.md#making-another-write-offline-capable)). A direct write could
overtake one still waiting in the queue, and lint refuses it outside a list of online-only modules.

What it does for you:

- **Errors.** A refusal throws `ApiError` with `status`, `message` (the server's wording), `code` and `body`. No answer
  throws `OfflineError`, an `ApiError` with status 0. Show either with `apiErrorMessage(error, fallback)`.
- **Order.** A `GET` waits while queued changes are being sent, so it can't return data from before them. A write waits
  up to 5 s for earlier edits to go first.
- **Time limits.** A write gives up after 20 s, plus time for an upload's size. Reads have no limit unless you pass
  `timeLimitMs`, as polls do.
- **The right account.** Every request names the account it was made for. If the tab changes account meanwhile, the answer is thrown away.
- **401.** Sends the person to sign in.

## Usage

```ts
import { api } from "@/web/lib/api/client";

// GET
const { user } = await api.get<{ user: User }>("/api/me");

// POST
const { post } = await api.post<{ post: Post }>("/api/posts", { title: "Hello" });

// PUT with FormData (file upload)
const formData = new FormData();
formData.append("file", file);
const { upload } = await api.put<{ upload: Upload }>("/api/users/me/avatar", formData);
```
