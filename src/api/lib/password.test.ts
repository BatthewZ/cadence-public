import { format } from "node:util";

import { scryptAsync } from "@noble/hashes/scrypt.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppBindings } from "../env";
import worker from "../index";
import { createTestD1, seedUser, TEST_TOKEN_HASH_PEPPER, TEST_USER } from "../test-utils";
import { resetAuthCache } from "./auth";
import { createMigratingVerify, hashPassword, verifyPassword } from "./password";

describe("password hashing (PBKDF2)", () => {
  it("returns salt:hash format with correct lengths", async () => {
    const hash = await hashPassword("test-password");
    const parts = hash.split(":");
    expect(parts).toHaveLength(2);
    expect(parts[0].length).toBe(32);
    expect(parts[1].length).toBe(64);
  });

  it("produces unique hashes for same password (different salts)", async () => {
    const hash1 = await hashPassword("same-password");
    const hash2 = await hashPassword("same-password");
    expect(hash1).not.toBe(hash2);
  });

  it("verifies correct password", async () => {
    const password = "my-secure-password";
    const hash = await hashPassword(password);
    expect(await verifyPassword({ hash, password })).toBe(true);
  });

  it("rejects wrong password", async () => {
    const hash = await hashPassword("correct-password");
    expect(await verifyPassword({ hash, password: "wrong-password" })).toBe(false);
  });

  it("rejects malformed hashes", async () => {
    expect(await verifyPassword({ hash: "invalid", password: "test" })).toBe(false);
    expect(await verifyPassword({ hash: "", password: "test" })).toBe(false);
  });
});

async function scryptHash(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const key = await scryptAsync(password.normalize("NFKC"), salt, {
    N: 16384,
    r: 16,
    p: 1,
    dkLen: 64,
    maxmem: 128 * 16384 * 16 * 2,
  });
  const keyHex = Array.from(new Uint8Array(key))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${salt}:${keyHex}`;
}

describe("scrypt migration shim", () => {
  it("verifies a legacy scrypt hash and calls onMigrated", async () => {
    const onMigrated = vi.fn().mockResolvedValue(undefined);
    const verify = createMigratingVerify(onMigrated);

    const password = "legacy-password";
    const hash = await scryptHash(password);

    expect(await verify({ hash, password })).toBe(true);
    expect(onMigrated).toHaveBeenCalledOnce();

    const [oldHash, newHash] = onMigrated.mock.calls[0] as [string, string];
    expect(oldHash).toBe(hash);
    expect(newHash.split(":")[1].length).toBe(64);
  });

  it("rejects wrong password against scrypt hash", async () => {
    const onMigrated = vi.fn().mockResolvedValue(undefined);
    const verify = createMigratingVerify(onMigrated);

    const hash = await scryptHash("correct");

    expect(await verify({ hash, password: "wrong" })).toBe(false);
    expect(onMigrated).not.toHaveBeenCalled();
  });

  it("still works if onMigrated fails", async () => {
    const onMigrated = vi.fn().mockRejectedValue(new Error("DB error"));
    const verify = createMigratingVerify(onMigrated);

    const password = "test-password";
    const hash = await scryptHash(password);

    expect(await verify({ hash, password })).toBe(true);
    expect(onMigrated).toHaveBeenCalledOnce();
  });

  it("handles PBKDF2 hashes without calling onMigrated", async () => {
    const onMigrated = vi.fn().mockResolvedValue(undefined);
    const verify = createMigratingVerify(onMigrated);

    const password = "new-password";
    const hash = await hashPassword(password);

    expect(await verify({ hash, password })).toBe(true);
    expect(onMigrated).not.toHaveBeenCalled();
  });
});

describe("signing in with a legacy hash that cannot be migrated", () => {
  const PASSWORD = "legacy-password";
  const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"] as const;

  afterEach(() => {
    vi.restoreAllMocks();
    resetAuthCache();
  });

  it("signs the person in and logs neither the old hash nor the new one", async () => {
    const { d1, dispose } = await createTestD1();
    try {
      await seedUser(d1);
      const oldHash = await scryptHash(PASSWORD);
      await d1.batch([
        d1.prepare("UPDATE user SET emailVerified = 1 WHERE id = ?").bind(TEST_USER.id),
        d1
          .prepare(
            "INSERT INTO account (id, userId, accountId, providerId, password, createdAt, updatedAt) VALUES ('a', ?1, ?1, 'credential', ?2, 0, 0)"
          )
          .bind(TEST_USER.id, oldHash),
        d1.prepare(
          "CREATE TRIGGER refuse_migration BEFORE UPDATE ON account BEGIN SELECT RAISE(ABORT, 'account is read-only'); END"
        ),
      ]);
      const spies = CONSOLE_METHODS.map((method) =>
        vi.spyOn(console, method).mockImplementation(() => {})
      );
      resetAuthCache();

      const res = await worker.fetch(
        new Request("https://cadence.example.com/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://cadence.example.com",
            "cf-connecting-ip": "203.0.113.7",
          },
          body: JSON.stringify({ email: TEST_USER.email, password: PASSWORD }),
        }),
        {
          DB: d1,
          BETTER_AUTH_URL: "https://cadence.example.com",
          BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-to-use",
          TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER,
        } as unknown as AppBindings,
        { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toContain("session_token");
      const logged = spies.flatMap((spy) =>
        spy.mock.calls.map((args: unknown[]) => format(...args))
      );
      const report = logged.filter((line) => line.includes("Failed to migrate scrypt hash"));
      expect(report).toHaveLength(1);
      expect(report[0]).toContain("account is read-only");
      expect(logged.join("\n")).not.toMatch(/[0-9a-f]{64}/);
      expect(logged.join("\n")).not.toContain(oldHash.split(":")[0]);
      expect(report[0]).toContain("params: [redacted]");
    } finally {
      await dispose();
    }
  });
});
