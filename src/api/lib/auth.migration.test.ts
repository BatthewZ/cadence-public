/// <reference types="@cloudflare/workers-types" />
import fs from "node:fs";
import path from "node:path";

import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

const BACKFILL_MIGRATION = "0035_backfill_email_verified.sql";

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

async function applyMigration(d1: D1Database, file: string): Promise<void> {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf-8").trim();
  const stmts = splitStatements(sql);
  if (stmts.length === 0) return;
  await d1.batch(stmts.map((s) => d1.prepare(s)));
}

function migrationsBeforeBackfill(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) => f < BACKFILL_MIGRATION);
}

async function seedUnverifiedUser(d1: D1Database, id: string, email: string) {
  const now = Math.floor(Date.now() / 1000);
  await d1
    .prepare(
      "INSERT INTO user (id, name, email, emailVerified, image, createdAt, updatedAt) VALUES (?, ?, ?, 0, NULL, ?, ?)"
    )
    .bind(id, `User ${id}`, email, now, now)
    .run();
}

describe("0035_backfill_email_verified", () => {
  let mf: Miniflare;
  let d1: D1Database;

  beforeAll(async () => {
    mf = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      d1Databases: ["DB"],
    });
    d1 = await mf.getD1Database("DB");
    for (const file of migrationsBeforeBackfill()) {
      await applyMigration(d1, file);
    }
  });

  afterAll(async () => {
    await mf.dispose();
  });

  it("verifies every account that predates the flag, and leaves later ones alone", async () => {
    await seedUnverifiedUser(d1, "legacy-owner", "owner@example.com");
    await seedUnverifiedUser(d1, "legacy-member", "member@example.com");
    await seedUnverifiedUser(d1, "legacy-dev-login", "some@email.com");

    const before = await d1
      .prepare("SELECT COUNT(*) AS n FROM user WHERE emailVerified = 0")
      .first<{ n: number }>();
    expect(before?.n).toBe(3);

    await applyMigration(d1, BACKFILL_MIGRATION);

    const stranded = await d1
      .prepare("SELECT id FROM user WHERE emailVerified = 0")
      .all<{ id: string }>();
    expect(stranded.results).toEqual([]);

    const verified = await d1
      .prepare("SELECT COUNT(*) AS n FROM user WHERE emailVerified = 1")
      .first<{ n: number }>();
    expect(verified?.n).toBe(3);
  });

  it("is idempotent and cannot un-verify anyone", async () => {
    await applyMigration(d1, BACKFILL_MIGRATION);

    const stranded = await d1
      .prepare("SELECT COUNT(*) AS n FROM user WHERE emailVerified = 0")
      .first<{ n: number }>();
    expect(stranded?.n).toBe(0);
  });

  it("does not grandfather accounts created after it has run", async () => {
    await seedUnverifiedUser(d1, "post-migration-signup", "newcomer@example.com");

    const row = await d1
      .prepare("SELECT emailVerified FROM user WHERE id = ?")
      .bind("post-migration-signup")
      .first<{ emailVerified: number }>();
    expect(row?.emailVerified).toBe(0);
  });
});
