import fs from "node:fs";
import path from "node:path";

import { Miniflare } from "miniflare";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

function splitStatements(sql: string): string[] {
  return sql
    .split(/-->\s*statement-breakpoint/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 0 &&
        !s.split("\n").every((line) => line.trim().startsWith("--") || line.trim() === "")
    );
}

async function applyMigrations(d1: D1Database): Promise<void> {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f: string) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf-8").trim();
    if (!sql) continue;

    const stmts = splitStatements(sql);
    if (stmts.length === 0) continue;

    const prepared = stmts.map((s) => d1.prepare(s));
    await d1.batch(prepared);
  }
}

export async function createTestD1(): Promise<{
  d1: D1Database;
  dispose: () => Promise<void>;
}> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ["DB"],
  });

  const d1 = await mf.getD1Database("DB");
  await applyMigrations(d1);

  return {
    d1,
    dispose: () => mf.dispose(),
  };
}

export async function createTestD1WithR2(): Promise<{
  d1: D1Database;
  storage: R2Bucket;
  dispose: () => Promise<void>;
}> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ["DB"],
    r2Buckets: ["STORAGE"],
  });

  const d1 = await mf.getD1Database("DB");
  const storage = (await mf.getR2Bucket("STORAGE")) as unknown as R2Bucket;
  await applyMigrations(d1);

  return {
    d1,
    storage,
    dispose: () => mf.dispose(),
  };
}
