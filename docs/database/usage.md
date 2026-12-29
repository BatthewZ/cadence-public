# Using the Database

Each request has one Drizzle client, set up in `src/api/index.ts`. Handlers take it from the context with `c.get("db")`.
Code that runs outside a request, such as a scheduled job, makes its own with `createDb(env.DB)` from `src/db`.

## D1's limits

- **100 bound parameters per statement.** An insert uses one per column per row, and `inArray` one per id, on top of the
  rest of the query. `insertStatements` and `chunkIds` in `src/api/lib/d1-limits.ts` split the work, and `runBatches`
  runs it. To filter by a list of ids, `inIdList` in `src/api/lib/access.ts` sends the whole list as one parameter. The
  test database has the same limit, so a test at a realistic size catches a statement that is too big.
- **No interactive transactions.** `db.batch([...])` is the only atomic unit: every statement applies, or none does. A
  condition checked in an earlier query can be out of date by the time the batch runs, so repeat it in the statement's `WHERE`.

`db.batch` also saves round trips when a handler needs several independent reads. See
[Query Examples](./query-examples.md#batch-multiple-queries).
