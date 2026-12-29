# Migration Workflow

| Command                     | Script                                             | Purpose                                                         |
| --------------------------- | -------------------------------------------------- | --------------------------------------------------------------- |
| `bun run db:generate`       | `drizzle-kit generate`                             | Diff schema against migrations and generate new SQL             |
| `bun run db:migrate:local`  | `wrangler d1 migrations apply cadence_au --local`  | Apply pending migrations to the local D1 database               |
| `bun run db:migrate:remote` | `wrangler d1 migrations apply cadence_au --remote` | Apply pending migrations to the remote (production) D1 database |

Migration files are stored in the `migrations/` directory as numbered SQL files (e.g. `0000_young_tigra.sql`). These are standard SQL and are applied in order.

### Hand-written migrations

Most migrations are produced by `db:generate`. Some are written by hand, because `drizzle-kit` can't derive them from two
schemas: a table rebuild it would sequence unsafely, or a change to **data**. `wrangler d1 migrations apply` applies
every file in `migrations/` in name order, so a file needs only a number that sorts correctly. The older hand-written
ones have no entry in `migrations/meta/_journal.json`; `0040` and `0041` do, with a snapshot of the unchanged schema, so
`db:generate` picks the next free number.

| Migration                              | Kind          | What it does                                                                               |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| `0025_webhook_projectid_cascade`       | Schema        | Rebuilds `webhook` so `projectId` cascades on project deletion                             |
| `0026_unique_position_indexes`         | Schema + data | Repacks duplicate `position` values, then adds the unique indexes that stop them recurring |
| `0035_backfill_email_verified`         | **Data only** | Grandfathers `user.emailVerified` for accounts that predate mandatory verification         |
| `0036_normalize_invitation_email`      | **Data only** | Canonicalises `invitation.email` to its trimmed, lower-cased form                          |
| `0037_workspace_policy`                | Schema        | Adds the nullable `workspace.policy` JSON column for admin-configurable governance toggles |
| `0038_task_activity_apitoken_set_null` | Schema        | Rebuilds `task_activity` so `apiTokenId` is set null on token deletion                     |
| `0040_delete_stored_secrets`           | **Data only** | Deletes retry answers that contain an API token, webhook secret or calendar address        |
| `0041_end_former_member_credentials`   | **Data only** | Ends API tokens and calendar feeds of people who have left the workspace                   |

Every **data-only** migration in this table is idempotent — each `UPDATE` carries a `WHERE` clause that excludes rows already in the target state — so re-application is a no-op. The schema ones are not, and do not need to be: `wrangler d1 migrations apply` records what it has run in the `d1_migrations` table and never re-applies a file. Idempotency matters for the data migrations because their statements are the kind a human might reasonably paste into a console by hand while debugging.

#### `0035_backfill_email_verified` (data only)

Must ship with `requireEmailVerification` in `src/api/lib/auth.ts`. Accounts made before that rule have
`emailVerified = 0`, so without this every existing user is refused sign-in, with no way back in on their own.

#### `0036_normalize_invitation_email` (data only)

Folds stored invitation addresses to the trimmed, lower-case form they are now written in. Where that leaves two pending
invitations for one address in a workspace, the newest stays and the others become `revoked`, so their links stop working.

#### `0037_workspace_policy` (schema)

Adds a nullable column and fills in nothing, on purpose: see [Schema § `workspace.policy`](./schema.md#workspacepolicy).

#### `0040` and `0041` (data only)

Both have to be [run once more after the deploy](../deployment/redeploying.md#after-deploying-1380-run-0040-and-0041-again),
because the old Worker can recreate what they remove.

#### `0038_task_activity_apitoken_set_null` (schema)

`0028` added `task_activity.apiTokenId` with `ALTER TABLE ... ADD ... REFERENCES api_token(id)` and no `ON DELETE` clause, so the database enforced NO ACTION while the schema declared `set null`. Deleting a token that any activity row pointed at failed, and so did the `user → api_token` cascade on account deletion. `0038` rebuilds the table with the same pattern as `0025`: create `__new_task_activity`, copy every row, drop, rename, recreate `task_activity_task_idx`. Every row and column value is kept.

**Trap:** `drizzle-kit generate` drops the `ON DELETE` action when it adds a foreign-key column to an existing table with `ALTER TABLE ... ADD`. This is how both `0023` and `0028` drifted. The generated snapshot still records the intended action, so `db:generate` reports nothing left to do. `src/api/migrations-match-schema.test.ts` catches this by comparing every foreign key the schema declares against `pragma_foreign_key_list` on a fully migrated database. If it fails after you generate a migration, write a table rebuild like this one by hand rather than changing the schema to match.

#### `0039_idempotency_key` (generated, renumbered)

Generated by `db:generate`, then renamed from `0035_…` (journal `idx` and snapshot renamed with it) so it sorts after the hand-written `0035`–`0038`. The generated SQL also re-emitted `ALTER TABLE workspace ADD policy`, because the `0034` snapshot predates the hand-written `0037`; that statement was removed. The `0039` snapshot now records `workspace.policy`, so later `db:generate` runs no longer re-emit it.

### Typical development cycle

1. Edit or add tables in `src/db/schema/`
2. Run `bun run db:generate` to create the migration
3. Run `bun run db:migrate:local` to apply locally
4. Test your changes with `bun run dev`
5. Before deploying, run `bun run db:migrate:remote` to apply to production
