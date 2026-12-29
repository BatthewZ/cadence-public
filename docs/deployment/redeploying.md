# Redeploying

```bash
bun run db:migrate:remote  # Apply pending migrations. Always run this
bun run deploy             # Build the frontend and deploy
```

Run both, in this order, every time. If a release has a section below, follow it after the deploy.

## Always run the migrations

`bun run deploy` doesn't apply them, and you can't tell from the diff whether there are any: some migrations change only
data. Migration `0035`, for example, marks existing accounts as verified. Deploying without it locks out every existing
user, workspace owners included.

The command costs nothing when there is nothing to do. It compares `migrations/` with what the database has recorded
and applies only what is missing.

## After deploying 1.38.0: run 0040 and 0041 again

```bash
bunx wrangler d1 execute cadence_au --remote --file migrations/0040_delete_stored_secrets.sql
bunx wrangler d1 execute cadence_au --remote --file migrations/0041_end_former_member_credentials.sql
```

Do this once, as soon as the new version is live. Migrations run before the deploy, so for a few minutes the old version
keeps working on the migrated database, and it can put back what they removed:

- `0040` deletes copies of API tokens, webhook secrets and calendar addresses that were kept for safe retries. The old
  version still stores them.
- `0041` ends the tokens and calendar feeds of people who are no longer in a workspace. The old version doesn't end them
  when it removes someone.

Both only touch rows that are still wrong, so running them again is safe. Use `execute` rather than
`db:migrate:remote`, which skips a migration it has already applied.

## Local development

`bun run dev` doesn't apply migrations either. Run `bun run db:migrate:local` after pulling. If sign-in fails for an
account that worked yesterday, check this first.
