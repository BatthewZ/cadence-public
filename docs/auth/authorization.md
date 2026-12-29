# Authorization

How the API decides whether a request may do what it asks, and the threat each rule answers. The rules live in a few
files, and everything else calls them:

| File                              | What it decides                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/shared/lib/roles.ts`         | the role a person has in a project (also used by the web app, to show or hide controls)    |
| `src/api/lib/access.ts`           | which project a task, subtask, comment or column belongs to, and the caller's access to it |
| `src/api/lib/workspace-roles.ts`  | who may change, remove or appoint whom                                                     |
| `src/api/middleware/authorize.ts` | the guards routes mount, and what an API token may reach                                   |
| `src/api/lib/api-tokens.ts`       | whether a token is genuine and still alive, and what its scopes cover                      |

The web app hides what a person can't do, but that is a courtesy. The server never relies on it.

See also [Middleware](../api/middleware.md#authorization-middleware) for how to mount the guards, and
[API Tokens](../api/api-tokens.md) for what integrations are promised.

## What people may do

### The workspace is the outer boundary

A project role only counts while the person still belongs to the project's workspace.

| Workspace role | Project role            | Access to the project |
| -------------- | ----------------------- | --------------------- |
| owner or admin | any or none             | admin                 |
| member         | admin, member or viewer | that role             |
| member         | none                    | none                  |
| none           | any                     | none                  |

_Threat: access that outlives the job._ If a project role were enough by itself, one forgotten `project_member` row
would let someone removed from the workspace keep reading, editing and exporting that project. Removal deletes those
rows; this rule means a missed one still grants nothing.

Removing someone ends everything they held in that workspace in one batch: project and team roles, API tokens and the
calendar feed address. Tokens and feed addresses don't come back if the person is invited again. The batch does nothing
if their role changed in the meantime (`409`), so an admin can't remove someone who has just been made an admin.

### Every URL leads to the same check

`/tasks/:taskId`, `/subtasks/:subtaskId`, `/comments/:commentId` and `/task-groups/:taskGroupId` name no project.
`requireAccess(resource, ...roles)` finds the owning project and applies the same rule as `/projects/:projectId`.

_Threat: the same data through another door._ A rule enforced on one URL and not another protects nothing.

Writes must name the roles they accept: `requireAccess("task", "admin", "member")`. Without roles, any access passes,
viewers included.

### Lists show only what the person could open

Search, dashboards, activity, My Tasks, labels and column lists read across projects behind a workspace guard, and that
guard only proves membership of the workspace. Their queries use `visibleProjectsFilter`, which keeps the projects the
person can open and, for a token, the projects the token may reach. A task still assigned to someone who lost access to
its project isn't listed for them.

### Nobody acts on an equal

The ranks are owner, admin, member. Changing or removing a member requires a strictly higher rank (`outranks`), and
only the owner may make someone an admin (`mayGrantAdmin`), by promotion or by invitation.

_Threat: one admin taking over._ If admins could act on each other, a newly promoted admin could remove all the
others. If admins could appoint admins, one could fill the workspace with peers that only the owner could remove.
Promotion and invitation reach the same result, so both ask the same function. A new way to change roles must ask it too.

There is no exception for yourself, so an admin can't step down without the owner. An exception for "it's only me" is
how a person ends up raising their own role.

The invitation route checks this before it says whether the address is already a member. Otherwise someone who may not
invite admins could use the error to find out who is in the workspace.

### Creating projects

An owner or admin can stop members from creating projects. `requireProjectCreation()` guards both ways to do it,
creating and duplicating. Whoever creates a project becomes its admin, so without the second guard anyone with an
old project could keep duplicating it. Owners and admins always pass, so the setting can't lock out the people who can
turn it back on. Import needs no guard: only owners and admins can import.

On a route without `:workspaceId`, mount it after `requireAccess("project", …)`, which resolves the workspace.
Mounted wrongly it throws, because letting the request through would skip the rule silently.

## What an API token may do

A token acts for the person who made it and can only narrow what they may do. Three things must agree:

1. **The person's role**, read again on every request. Lowering someone's role lowers their tokens.
2. **The token's scopes** (`requireTokenScope` and the read and write variants). An admin's `task:read` token can't write.
3. **The token's reach** (`tokenAllowsProject`): one workspace and, if it was limited, a list of projects.

Requests with a session cookie skip 2 and 3.

### Reach has two halves

_Threat: a leaked token opening more than it was made for._ A token works in one workspace even if its owner belongs to
several, so "one token per workspace" really contains a leak.

`requireAccess` checks both halves. A workspace guard sees only the workspace, so the handler behind it must apply the
project half:

| The route                                                                                                     | Use                                                                              |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| lists rows from several projects, behind a workspace guard                                                    | `visibleProjectsFilter(c, column)`                                               |
| has neither a workspace nor a project in its URL (notifications)                                              | `tokenWorkspaceScopeFilter` **and** `tokenProjectScopeFilter` in the same query  |
| found the project itself                                                                                      | `enforceTokenProjectBinding(c, project)`, after checking the person's own access |
| can't be done for part of a workspace (export, deleting the workspace, removing a member, workspace webhooks) | `enforceTokenWorkspaceWideAccess(c)`, which refuses limited tokens               |

`tokenProjectScopeFilter` alone, on a route with no workspace guard, leaks other workspaces: a token for "all projects"
adds no condition to it.

Return fewer rows where that is still a true answer. Refuse where a partial result would mislead: an export with
projects missing looks exactly like a complete one.

### Anything unreadable means no

A project list or scope list that can't be parsed counts as empty, an unknown project mode allows nothing, and an empty
list matches no rows. A damaged row, or one written by a newer version, can only lose access.

### Wildcards leave out deletion

`read:*` and `write:*` cover every read or write scope, but not `project:delete` or `task:delete`. Those have to be
granted by name. `write:*` doesn't include reading.

### A token can't obtain another credential

`rejectPatAuth()` refuses tokens, whatever their scopes, on token management, calendar feed management, invitation
links, the pending-invitations list and accepting an invitation.

_Threat: a leaked token that outlives its own revocation._ If it could mint a token, take a feed address or join a
workspace, revoking it would no longer end the intruder's access. Scopes can't express this, because the answer is no
for every scope. Give the refusal a message that names the credential the route protects.

### How a token is checked

- The database holds an HMAC of the token, keyed by `TOKEN_HASH_PEPPER`, which is a server secret. A copy of the database
  can't be used to sign in, or to check guesses. Without the pepper the server refuses to issue or check tokens rather
  than fall back to a weaker hash. A slow password hash isn't needed: tokens are 256 random bits, not guessable passwords.
- A token stops at `revokedAt`, `revokeAt` or `expiresAt`, whichever comes first, decided per request by
  `tokenStatus`. No cleanup job has to run first.
- A bad token gets `401` even when the request also carries a valid cookie. Falling back to the cookie would make a
  revoked token work again in that browser.
- Every failure says "Invalid API token". Saying which check failed would help someone sort stolen tokens.
- Calendar feed addresses use a separate kind of token (`cdn_cal_`). Calendar providers store and log those addresses,
  so they can only read the feed and never call the API.

## What a refusal says

| Situation                                                              | Answer                 |
| ---------------------------------------------------------------------- | ---------------------- |
| not signed in, or a bad token                                          | `401`                  |
| no such project, task, subtask, comment or column                      | `404` "Not found"      |
| it exists, but the person's role or the token's reach doesn't cover it | `403` "Forbidden"      |
| the token lacks a scope                                                | `403` naming the scope |
| project creation is turned off for members                             | `403` saying so        |

The plain "Forbidden" is the same for "not a member", "wrong role" and "token not allowed here", so a stolen token
can't be used to work out its limits or the shape of the workspace. Don't make it more helpful. The last two name the
cause because the caller has already proved they hold the token or belong to the workspace, and needs to know what to change.

File downloads and the calendar feed answer `404` for everything they refuse
([why](../api/error-handling.md#403-vs-404-for-an-unauthorized-read)). Guards run before the body is validated, so a
caller without access never gets `400` details.

## Invitations

An invitation token lets whoever holds it join, once signed in with the invited address. Three rules protect it.

**It leaves the server in two ways only:** the email to the invited address, and the admins' "copy link" request for one
pending invitation. It is never in a list, in the reply to creating an invitation, or in a webhook.
`INVITATION_PUBLIC_COLUMNS` and `toPublicInvitation` in the invitation handlers decide what is public.
_Threat:_ lists are cached and logged widely, and each copy would be a way in.

**Accepting proves control of the mailbox.** The checks are the same whether the invitation is named by token or by id:
it exists, it is pending, it hasn't expired, and the signed-in address is the invited one. Knowing an id is not
permission; admins can see ids. The address check is only worth something because accounts must verify their address
(`requireEmailVerification` in `src/api/lib/auth.ts`). Turn that off and anyone could register a colleague's address
and take their place.

**Accepting happens once.** Joining and marking the invitation used are one database batch, and the join is an insert
selected from the still-pending invitation. A lost race writes nothing. See
[Atomic Multi-Write](../api/error-handling.md#atomic-multi-write-acceptinvitation).

Addresses are compared through `normalizeEmail` everywhere. Comparing raw text hides an invitation from someone whose
address was typed with a capital letter.

### Known limit: invitation tokens are stored readable

Unlike API tokens they aren't hashed, so a leaked database copy would expose the links. They are still useless without
the verified mailbox, expire after seven days and work once. To hash them, "copy link" must first become a `POST`: it
would have to issue a new token each time, and as a `GET` an ordinary refetch would silently break a link already
shared. Links already sent would stop working on the day of the change.

## Adding a route

1. `requireAuth`, unless the route is public.
2. The scope guard for its resource.
3. `requireAccess(resource, ...roles)` if the URL names a project or something in one; otherwise a workspace guard.
4. If it reads or changes project data behind only a workspace guard, one of the helpers in the table above.
5. Its entry in `src/api/routes/route-guards.test.ts`, which walks every route and fails when one's guards are not
   what is declared there.
