import type { Context, MiddlewareHandler } from "hono";

import { createDb } from "../../db";
import type { ApiToken } from "../../db/schema";
import type { AppEnv } from "../env";

export type TestUserFixture = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export const TEST_USER = {
  id: "test-user-id",
  name: "Test User",
  email: "test@example.com",
  emailVerified: false,
  image: null,
  createdAt: new Date("2025-01-01"),
  updatedAt: new Date("2025-01-01"),
} as const;

export const TEST_USER_2 = {
  id: "test-user-2-id",
  name: "Test User 2",
  email: "test2@example.com",
  emailVerified: false,
  image: null,
  createdAt: new Date("2025-01-01"),
  updatedAt: new Date("2025-01-01"),
} as const;

export function makeTestUser(id: string, name: string): TestUserFixture {
  return {
    id,
    name,
    email: `${id}@example.com`,
    emailVerified: false,
    image: null,
    createdAt: new Date("2025-01-01"),
    updatedAt: new Date("2025-01-01"),
  };
}

export function fakePat(overrides: Partial<ApiToken> = {}): ApiToken {
  return {
    id: "test-api-token-id",
    userId: TEST_USER.id,
    workspaceId: "test-workspace-id",
    name: "test-token",
    tokenHash: "hash",
    tokenPrefix: "cdn_pat_test",
    scopes: JSON.stringify(["read:*", "write:*", "project:delete", "task:delete"]),
    projectScope: "all",
    projectIds: null,
    lastUsedAt: null,
    expiresAt: null,
    revokeAt: null,
    revokedAt: null,
    rotatedToId: null,
    createdAt: new Date(),
    ...overrides,
  };
}

export function fakeAuth(
  d1: D1Database,
  user: TestUserFixture = TEST_USER,
  opts?: {
    workspaceMembership?: { id: string; workspaceId?: string; role: "owner" | "admin" | "member" };
    projectAccess?: { role: "admin" | "member" | "viewer"; source: "workspace" | "project" };
    currentProject?: { id: string; workspaceId: string };
    apiToken?: ApiToken | null;
    env?: Record<string, unknown>;
    requestId?: string;
  }
): MiddlewareHandler<AppEnv> {
  return async (c: Context<AppEnv>, next) => {
    if (!c.env) {
      (c as unknown as { env: Record<string, unknown> }).env = {};
    }
    (c.env as Record<string, unknown>).DB = d1;
    if (opts?.env) {
      Object.assign(c.env as Record<string, unknown>, opts.env);
    }

    c.set("db", createDb(d1));
    c.set("user", user as never);
    c.set("session", null);
    c.set("requestId", opts?.requestId ?? "test-request-id");

    if (opts && "apiToken" in opts) {
      c.set("apiToken", opts.apiToken ?? null);
    }

    if (opts?.workspaceMembership) {
      c.set("workspaceMembership", {
        id: opts.workspaceMembership.id,
        workspaceId: opts.workspaceMembership.workspaceId ?? "test-workspace-id",
        role: opts.workspaceMembership.role,
      });
    }
    if (opts?.projectAccess) {
      c.set("projectAccess", opts.projectAccess);
    }
    if (opts?.currentProject) {
      c.set("currentProject", opts.currentProject);
    }

    await next();
  };
}

export function fakeEnv(d1: D1Database): MiddlewareHandler<AppEnv> {
  return async (c: Context<AppEnv>, next) => {
    if (!c.env) {
      (c as unknown as { env: Record<string, unknown> }).env = {};
    }
    (c.env as Record<string, unknown>).DB = d1;
    (c.env as Record<string, unknown>).TOKEN_HASH_PEPPER = TEST_TOKEN_HASH_PEPPER;
    c.set("db", createDb(d1));
    await next();
  };
}

export const TEST_TOKEN_HASH_PEPPER = "test-token-hash-pepper-do-not-use-in-production";
