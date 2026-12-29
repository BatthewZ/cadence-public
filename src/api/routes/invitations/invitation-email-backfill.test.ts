/// <reference types="@cloudflare/workers-types" />
import fs from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestD1, seedInvitation, seedUser, seedWorkspace, TEST_USER } from "../../test-utils";

const MIGRATION_PATH = path.resolve(
  __dirname,
  "../../../../migrations/0036_normalize_invitation_email.sql"
);

let d1: D1Database;
let dispose: () => Promise<void>;
let wsId: string;
let otherWsId: string;

async function runMigration(): Promise<void> {
  const sql = fs.readFileSync(MIGRATION_PATH, "utf-8");
  const statements = sql
    .split(/-->\s*statement-breakpoint/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 0 &&
        !s.split("\n").every((line) => line.trim().startsWith("--") || line.trim() === "")
    );
  expect(statements).toHaveLength(2);
  await d1.batch(statements.map((s) => d1.prepare(s)));
}

async function readInvitation(id: string) {
  return d1
    .prepare("SELECT email, status FROM invitation WHERE id = ?")
    .bind(id)
    .first<{ email: string; status: string }>();
}

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1, TEST_USER);
  wsId = await seedWorkspace(d1, TEST_USER.id, { name: "Backfill WS" });
  otherWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Other Backfill WS" });
});

afterAll(async () => {
  await dispose();
});

describe("0036 — invitation email normalisation backfill", () => {
  it("folds a legacy mixed-case, whitespace-padded address", async () => {
    await seedInvitation(d1, wsId, {
      id: "legacy-mixed",
      email: "  Legacy.Mixed@Example.COM ",
      invitedBy: TEST_USER.id,
      token: "legacy-mixed-token",
      status: "pending",
    });

    await runMigration();

    expect((await readInvitation("legacy-mixed"))?.email).toBe("legacy.mixed@example.com");
  });

  it("folds non-pending rows too, so historical invitations stay findable", async () => {
    await seedInvitation(d1, wsId, {
      id: "legacy-accepted",
      email: "Past.Member@Example.com",
      invitedBy: TEST_USER.id,
      token: "legacy-accepted-token",
      status: "accepted",
    });

    await runMigration();

    const row = await readInvitation("legacy-accepted");
    expect(row?.email).toBe("past.member@example.com");
    expect(row?.status).toBe("accepted");
  });

  it("keeps the newest of two pending rows that collide once folded, and revokes the older", async () => {
    await seedInvitation(d1, wsId, {
      id: "dup-older",
      email: "Dup@Example.com",
      invitedBy: TEST_USER.id,
      token: "dup-older-token",
      status: "pending",
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    await d1
      .prepare("UPDATE invitation SET createdAt = createdAt - 60 WHERE id = ?")
      .bind("dup-older")
      .run();
    await seedInvitation(d1, wsId, {
      id: "dup-newer",
      email: "DUP@EXAMPLE.COM",
      invitedBy: TEST_USER.id,
      token: "dup-newer-token",
      status: "pending",
    });

    await runMigration();

    expect(await readInvitation("dup-newer")).toEqual({
      email: "dup@example.com",
      status: "pending",
    });
    expect(await readInvitation("dup-older")).toEqual({
      email: "dup@example.com",
      status: "revoked",
    });
  });

  it("does not treat the same address in two workspaces as a duplicate", async () => {
    await seedInvitation(d1, wsId, {
      id: "cross-a",
      email: "Shared@Example.com",
      invitedBy: TEST_USER.id,
      token: "cross-a-token",
      status: "pending",
    });
    await seedInvitation(d1, otherWsId, {
      id: "cross-b",
      email: "SHARED@example.com",
      invitedBy: TEST_USER.id,
      token: "cross-b-token",
      status: "pending",
    });

    await runMigration();

    expect(await readInvitation("cross-a")).toEqual({
      email: "shared@example.com",
      status: "pending",
    });
    expect(await readInvitation("cross-b")).toEqual({
      email: "shared@example.com",
      status: "pending",
    });
  });

  it("is idempotent — a second application changes nothing", async () => {
    const before = await d1
      .prepare("SELECT id, email, status FROM invitation ORDER BY id")
      .all<{ id: string; email: string; status: string }>();

    await runMigration();
    await runMigration();

    const after = await d1
      .prepare("SELECT id, email, status FROM invitation ORDER BY id")
      .all<{ id: string; email: string; status: string }>();
    expect(after.results).toEqual(before.results);
  });
});
