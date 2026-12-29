import { format } from "node:util";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("better-auth", () => ({
  betterAuth: vi.fn(() => ({ api: { getSession: vi.fn() } })),
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: vi.fn(),
}));

vi.mock("../../db", () => ({
  createDb: vi.fn(),
}));

vi.mock("./email", () => ({
  createEmailService: vi.fn(() => ({ send: vi.fn() })),
}));

vi.mock("./password", () => ({
  hashPassword: vi.fn(),
  createMigratingVerify: vi.fn(() => vi.fn()),
}));

vi.mock("./password-reset-cooldown", () => ({
  isResetCooldownActive: vi.fn(() => Promise.resolve(false)),
}));

vi.mock("./email/templates/email-verification", () => ({
  emailVerificationEmail: vi.fn(),
}));

vi.mock("./email/templates/password-reset", () => ({
  passwordResetEmail: vi.fn(),
}));

import { betterAuth, type BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { APIError } from "better-auth/api";
import { DrizzleQueryError } from "drizzle-orm/errors";

import {
  createAuth,
  parseTrustedOrigins,
  resetAllowedOriginCache,
  resetAuthCache,
  resolveAllowedOrigin,
} from "./auth";
import { createEmailService } from "./email";
import { emailVerificationEmail } from "./email/templates/email-verification";
import { passwordResetEmail } from "./email/templates/password-reset";

const mockBetterAuth = vi.mocked(betterAuth);

function fakeEnv(overrides?: Partial<Record<string, unknown>>) {
  return {
    DB: {} as D1Database,
    BETTER_AUTH_SECRET: "test-secret",
    BETTER_AUTH_URL: "http://localhost:8787",
    TOKEN_HASH_PEPPER: "test-pepper",
    ASSETS: {} as Fetcher,
    ...overrides,
  };
}

describe("createAuth caching", () => {
  beforeEach(() => {
    resetAuthCache();
    mockBetterAuth.mockClear();
  });

  it("returns a cached instance on repeated calls with the same env", () => {
    const env = fakeEnv();
    const first = createAuth(env);
    const second = createAuth(env);

    expect(first).toBe(second);
    expect(mockBetterAuth).toHaveBeenCalledTimes(1);
  });

  it("recreates the instance when BETTER_AUTH_SECRET changes", () => {
    const env1 = fakeEnv({ BETTER_AUTH_SECRET: "secret-a" });
    const env2 = fakeEnv({ BETTER_AUTH_SECRET: "secret-b" });

    const first = createAuth(env1);
    const second = createAuth(env2);

    expect(first).not.toBe(second);
    expect(mockBetterAuth).toHaveBeenCalledTimes(2);
  });

  it("resetAuthCache forces a fresh instance on next call", () => {
    const env = fakeEnv();
    const first = createAuth(env);
    resetAuthCache();
    const second = createAuth(env);

    expect(first).not.toBe(second);
    expect(mockBetterAuth).toHaveBeenCalledTimes(2);
  });
});

describe("what Better Auth reports", () => {
  const CREDENTIAL = "5b7e6f0a-31c4-4f0e-9d55-2f1b3a4c5d6e";

  function reportingOptions() {
    resetAuthCache();
    mockBetterAuth.mockClear();
    createAuth(fakeEnv());
    const { logger, onAPIError } = mockBetterAuth.mock.calls[0][0];
    if (!logger?.log || !onAPIError?.onError) throw new Error("reporting is not configured");
    return { log: logger.log, onError: onAPIError.onError };
  }

  function linesFrom(report: () => void): string {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    report();
    const lines = spy.mock.calls.flat().join("\n");
    spy.mockRestore();
    return lines;
  }

  const failedQuery = () =>
    new DrizzleQueryError(
      "select * from verification where identifier = ?",
      [`reset-password:${CREDENTIAL}`],
      new Error("D1_ERROR: no such table: verification")
    );

  it("names the rejected address without the credential in it", () => {
    const { log } = reportingOptions();

    const lines = linesFrom(() =>
      log("error", `Invalid callbackURL: https://old.example.com/invite/${CREDENTIAL}`)
    );

    expect(lines).toContain("Invalid callbackURL: https://old.example.com/invite/:token");
    expect(lines).not.toContain(CREDENTIAL);
  });

  it.each([
    ["on its own", (error: Error): unknown => error],
    ["inside another value", (error: Error): unknown => ({ failure: { error } })],
  ])("keeps the query and its cause but not its values, with the error %s", (_, wrap) => {
    const { log } = reportingOptions();

    const lines = linesFrom(() => log("error", "Error", wrap(failedQuery())));

    expect(lines).toContain("select * from verification");
    expect(lines).toContain("no such table: verification");
    expect(lines).not.toContain(CREDENTIAL);
  });

  it.each([
    ["sign-in", "/sign-in/email", "User not found"],
    ["password reset", "/request-password-reset", "Reset Password: User not found"],
  ])("does not name the unknown address at %s", async (_, path, reported) => {
    const address = "nobody@example.com";
    const real = await vi.importActual<typeof import("better-auth")>("better-auth");
    resetAuthCache();
    mockBetterAuth.mockClear();
    createAuth(fakeEnv());
    const auth = real.betterAuth({
      ...mockBetterAuth.mock.calls[0][0],
      database: memoryAdapter({ user: [], account: [], session: [], verification: [] }),
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    await auth.handler(
      new Request(`http://localhost:8787/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:8787" },
        body: JSON.stringify({ email: address, password: "a long enough password" }),
      })
    );

    const lines = spy.mock.calls.flat().join("\n");
    spy.mockRestore();
    expect(lines).toContain(reported);
    expect(lines).toContain("[email]");
    expect(lines).not.toContain(address);
  });

  it("hands an unexpected error to the app's own error handler", () => {
    const { onError } = reportingOptions();
    const error = failedQuery();

    expect(() => onError(error, {} as never)).toThrow(error);
  });

  it("answers its own errors itself, logging only server errors", () => {
    const { onError } = reportingOptions();

    const lines = linesFrom(() => {
      void onError(new APIError("BAD_REQUEST", { message: "too short" }), {} as never);
      void onError(new APIError("INTERNAL_SERVER_ERROR", { message: "no session" }), {} as never);
    });

    expect(lines).toContain("no session");
    expect(lines).not.toContain("too short");
  });
});

describe("an account email that cannot be sent", () => {
  const ADDRESS = "someone@example.com";
  const RESET_LINK = "https://cadence.example.com/reset?token=5b7e6f0a31c44f0e";

  it.each([
    [
      "Failed to send password reset email",
      (options: BetterAuthOptions) => options.emailAndPassword?.sendResetPassword,
    ],
    [
      "Failed to send verification email",
      (options: BetterAuthOptions) => options.emailVerification?.sendVerificationEmail,
    ],
  ])("is reported as %j with the user id, not the address", async (message, senderIn) => {
    const letter = { subject: "s", html: "h", text: "t" };
    vi.mocked(passwordResetEmail).mockReturnValue(letter);
    vi.mocked(emailVerificationEmail).mockReturnValue(letter);
    vi.mocked(createEmailService).mockReturnValue({
      send: () => Promise.reject(new Error(`mail provider refused ${ADDRESS}`)),
    });
    resetAuthCache();
    mockBetterAuth.mockClear();
    createAuth(fakeEnv());
    const send = senderIn(mockBetterAuth.mock.calls[0][0]);
    if (!send) throw new Error("no sender is configured");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await send({ user: { id: "u1", email: ADDRESS }, url: RESET_LINK, token: "t" } as never);

    const lines = errorSpy.mock.calls.map((args: unknown[]) => format(...args)).join("\n");
    errorSpy.mockRestore();
    expect(lines).toContain(message);
    expect(lines).toContain("mail provider refused [email]");
    expect(lines).not.toContain(ADDRESS);
    expect(lines).toContain("u1");
  });
});

describe("parseTrustedOrigins", () => {
  it("returns [] for undefined input", () => {
    expect(parseTrustedOrigins(undefined)).toEqual([]);
  });

  it("returns [] for empty string", () => {
    expect(parseTrustedOrigins("")).toEqual([]);
  });

  it("returns [] for whitespace-only input", () => {
    expect(parseTrustedOrigins("   ")).toEqual([]);
  });

  it("parses a single origin", () => {
    expect(parseTrustedOrigins("https://a.com")).toEqual(["https://a.com"]);
  });

  it("parses comma-separated origins", () => {
    expect(parseTrustedOrigins("https://a.com,https://b.com")).toEqual([
      "https://a.com",
      "https://b.com",
    ]);
  });

  it("trims whitespace around origins", () => {
    expect(parseTrustedOrigins("https://a.com , https://b.com")).toEqual([
      "https://a.com",
      "https://b.com",
    ]);
  });

  it("handles trailing comma", () => {
    expect(parseTrustedOrigins("https://a.com,")).toEqual(["https://a.com"]);
  });

  it("handles double comma (empty segment)", () => {
    expect(parseTrustedOrigins("https://a.com,,https://b.com")).toEqual([
      "https://a.com",
      "https://b.com",
    ]);
  });
});

describe("resolveAllowedOrigin", () => {
  beforeEach(() => {
    resetAllowedOriginCache();
  });

  const baseUrl = "http://localhost:8787";

  it("returns origin when it matches baseUrl", () => {
    expect(resolveAllowedOrigin(baseUrl, baseUrl)).toBe(baseUrl);
  });

  it("returns origin when it matches a trusted origin", () => {
    expect(resolveAllowedOrigin("https://trusted.com", baseUrl, "https://trusted.com")).toBe(
      "https://trusted.com"
    );
  });

  it("returns null for unlisted origin", () => {
    expect(resolveAllowedOrigin("https://evil.com", baseUrl)).toBeNull();
  });

  it("returns null for unlisted origin with trusted origins set", () => {
    expect(resolveAllowedOrigin("https://evil.com", baseUrl, "https://trusted.com")).toBeNull();
  });

  it("handles undefined trustedOrigins", () => {
    expect(resolveAllowedOrigin(baseUrl, baseUrl, undefined)).toBe(baseUrl);
  });
});

describe("email verification policy", () => {
  beforeEach(() => {
    resetAuthCache();
    mockBetterAuth.mockClear();
  });

  function optionsFor() {
    createAuth(fakeEnv());
    return mockBetterAuth.mock.calls[0][0];
  }

  it("requires a verified email before sign-in", () => {
    expect(optionsFor().emailAndPassword?.requireEmailVerification).toBe(true);
  });

  it("re-sends the verification link on a refused sign-in", () => {
    expect(optionsFor().emailVerification?.sendOnSignIn).toBe(true);
  });

  it("signs the user in when they follow the verification link", () => {
    expect(optionsFor().emailVerification?.autoSignInAfterVerification).toBe(true);
  });
});
