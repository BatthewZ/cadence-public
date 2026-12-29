/// <reference types="@cloudflare/workers-types" />

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb, type Database } from "../../db";
import type { AppBindings } from "../env";
import type { TelemetryEvent, TelemetrySink } from "../lib/telemetry/types";
import { createTestD1, seedUser, seedWorkspace, TEST_USER } from "../test-utils";
import { processScheduledTokenRevocations } from "./api-token-revocation";
import { handleScheduled } from "./index";

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;
let workspaceId: string;

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;

  await seedUser(d1, TEST_USER);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
});

beforeEach(async () => {
  db = createDb(d1);
  await d1.prepare("DELETE FROM api_token").run();
});

afterAll(async () => {
  await dispose();
});

function toSec(d: Date | null): number | null {
  return d === null ? null : Math.floor(d.getTime() / 1000);
}

async function seedApiToken(opts: {
  id?: string;
  revokeAt?: Date | null;
  revokedAt?: Date | null;
}): Promise<string> {
  const id = opts.id ?? crypto.randomUUID();
  const now = toSec(new Date()) ?? 0;
  const hash = `hash-${id}`.padEnd(64, "0").slice(0, 64);
  await d1
    .prepare(
      `INSERT INTO api_token (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, projectIds, lastUsedAt, expiresAt, revokeAt, revokedAt, rotatedToId, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      TEST_USER.id,
      workspaceId,
      "Sweep target",
      hash,
      "cdn_pat_xxxx",
      JSON.stringify(["workspace:read"]),
      "all",
      null,
      null,
      null,
      toSec(opts.revokeAt ?? null),
      toSec(opts.revokedAt ?? null),
      null,
      now
    )
    .run();
  return id;
}

async function seedBacklog(count: number): Promise<void> {
  const insert = d1.prepare(
    `INSERT INTO api_token (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, revokeAt, createdAt)
     VALUES (?1, ?2, ?3, 'Backlog', ?1, 'cdn_pat_xxxx', '[]', 'all', ?4, 0)`
  );
  await d1.batch(
    Array.from({ length: count }, (_, i) =>
      insert.bind(`backlog-${i}`, TEST_USER.id, workspaceId, toSec(daysAgo(1)))
    )
  );
}

async function countUnrevoked(): Promise<number | undefined> {
  const row = await d1
    .prepare("SELECT COUNT(*) AS n FROM api_token WHERE revokedAt IS NULL")
    .first<{ n: number }>();
  return row?.n;
}

async function readRevokedAt(id: string): Promise<number | null> {
  const row = await d1
    .prepare("SELECT revokedAt FROM api_token WHERE id = ?")
    .bind(id)
    .first<{ revokedAt: number | null }>();
  return row?.revokedAt ?? null;
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

describe("processScheduledTokenRevocations", () => {
  it("revokes a token whose revokeAt is in the past and revokedAt is null", async () => {
    const id = await seedApiToken({ revokeAt: daysAgo(1) });

    const count = await processScheduledTokenRevocations(db);

    expect(count).toBe(1);
    const revokedAt = await readRevokedAt(id);
    expect(revokedAt).not.toBeNull();
    expect(revokedAt).toBeGreaterThan(Math.floor(Date.now() / 1000) - 60);
  });

  it("leaves a token whose revokeAt is in the future untouched", async () => {
    const id = await seedApiToken({ revokeAt: daysFromNow(3) });

    const count = await processScheduledTokenRevocations(db);

    expect(count).toBe(0);
    expect(await readRevokedAt(id)).toBeNull();
  });

  it("leaves a token that is already revoked untouched (does not move the audit timestamp)", async () => {
    const originalRevokedAt = daysAgo(2);
    const id = await seedApiToken({
      revokeAt: daysAgo(3),
      revokedAt: originalRevokedAt,
    });

    const count = await processScheduledTokenRevocations(db);

    expect(count).toBe(0);
    const revokedAt = await readRevokedAt(id);
    expect(revokedAt).toBe(toSec(originalRevokedAt));
  });

  it("leaves a token with no scheduled revocation (revokeAt = null) untouched", async () => {
    const id = await seedApiToken({ revokeAt: null });

    const count = await processScheduledTokenRevocations(db);

    expect(count).toBe(0);
    expect(await readRevokedAt(id)).toBeNull();
  });

  it("returns the count of revoked tokens for a mixed batch", async () => {
    const due1 = await seedApiToken({ revokeAt: daysAgo(1) });
    const due2 = await seedApiToken({ revokeAt: daysAgo(5) });
    const future = await seedApiToken({ revokeAt: daysFromNow(1) });
    const originalAlreadyRevokedAt = daysAgo(1);
    const alreadyRevoked = await seedApiToken({
      revokeAt: originalAlreadyRevokedAt,
      revokedAt: originalAlreadyRevokedAt,
    });
    const never = await seedApiToken({ revokeAt: null });

    const count = await processScheduledTokenRevocations(db);

    expect(count).toBe(2);
    expect(await readRevokedAt(due1)).not.toBeNull();
    expect(await readRevokedAt(due2)).not.toBeNull();
    expect(await readRevokedAt(future)).toBeNull();
    expect(await readRevokedAt(alreadyRevoked)).toBe(toSec(originalAlreadyRevokedAt));
    expect(await readRevokedAt(never)).toBeNull();
  });

  it("finalises a backlog of 250 in one sweep and keeps an earlier manual revocation", async () => {
    const manualRevokedAt = daysAgo(2);
    const manual = await seedApiToken({ revokeAt: daysAgo(3), revokedAt: manualRevokedAt });
    await seedBacklog(250);

    expect(await processScheduledTokenRevocations(db)).toBe(250);
    expect(await countUnrevoked()).toBe(0);
    expect(await readRevokedAt(manual)).toBe(toSec(manualRevokedAt));
  });

  it("two sweeps at once count each of 250 tokens once", async () => {
    await seedBacklog(250);

    const counts = await Promise.all([
      processScheduledTokenRevocations(db),
      processScheduledTokenRevocations(db),
    ]);

    expect(counts[0] + counts[1]).toBe(250);
    expect(await countUnrevoked()).toBe(0);
  });

  it("handles an empty table without throwing", async () => {
    const count = await processScheduledTokenRevocations(db);
    expect(count).toBe(0);
  });

  it("emits a cron_task telemetry event with taskName='api-token-revocation' when scheduled handler runs", async () => {
    await seedApiToken({ revokeAt: daysAgo(1) });

    const events: TelemetryEvent[] = [];
    const fakeSink: TelemetrySink = {
      track: (event) => {
        events.push(event);
      },
      flush: () => Promise.resolve(),
    };

    const telemetryModule = await import("../lib/telemetry");
    const spy = vi.spyOn(telemetryModule, "createTelemetrySink").mockReturnValue(fakeSink);

    try {
      const env: AppBindings = {
        DB: d1,
        BETTER_AUTH_SECRET: "test-secret",
        BETTER_AUTH_URL: "http://localhost",
        TOKEN_HASH_PEPPER: "test-pepper",
        ASSETS: {} as Fetcher,
      };
      const scheduledEvent: ScheduledEvent = {
        scheduledTime: Date.now(),
        cron: "*/5 * * * *",
        type: "scheduled",
        noRetry: () => {},
      } as ScheduledEvent;

      await handleScheduled(scheduledEvent, env);

      const tokenEvent = events.find(
        (e) => e.type === "cron_task" && e.taskName === "api-token-revocation"
      );
      expect(tokenEvent).toBeDefined();
      if (tokenEvent && tokenEvent.type === "cron_task") {
        expect(tokenEvent.success).toBe(true);
        expect(tokenEvent.count).toBe(1);
        expect(typeof tokenEvent.durationMs).toBe("number");
      }
    } finally {
      spy.mockRestore();
    }
  });
});
