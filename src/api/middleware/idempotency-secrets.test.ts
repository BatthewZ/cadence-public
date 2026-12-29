/// <reference types="@cloudflare/workers-types" />

import fs from "node:fs";
import path from "node:path";

import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  WRITE_ERROR_CODES,
} from "../../shared/constants/offline-sync";
import type { AppEnv } from "../env";
import routes from "../routes";
import {
  createTestD1,
  fakeAuth,
  seedProject,
  seedUser,
  seedWebhook,
  seedWorkspace,
  TEST_USER,
} from "../test-utils";
import { idempotency } from "./idempotency";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../../migrations");

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;
let workspaceWebhookId: string;
let projectWebhookId: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);
  workspaceWebhookId = (await seedWebhook(d1, workspaceId)).id;
  projectWebhookId = (await seedWebhook(d1, workspaceId, { projectId })).id;
});

afterAll(async () => {
  await dispose();
});

beforeEach(async () => {
  await d1.prepare("DELETE FROM idempotency_key").run();
});

function buildApp() {
  const app = new Hono<AppEnv>();
  app.use(
    "/api/*",
    fakeAuth(d1, TEST_USER, {
      apiToken: null,
      env: {
        TOKEN_HASH_PEPPER: "test-pepper",
        BETTER_AUTH_SECRET: "test-secret",
        BETTER_AUTH_URL: "https://cadence.example.com",
      },
    })
  );
  app.use("/api/*", idempotency);
  app.route("/api", routes);
  return app;
}

interface SecretBody {
  token?: { plaintext?: string };
  webhook?: { secret?: string };
  url?: string;
}

interface SecretCall {
  name: string;
  method: "POST" | "PATCH";
  path: () => string | Promise<string>;
  body: unknown;
  secret: (body: SecretBody) => string | undefined;
}

const newWebhook = {
  name: "Hook",
  url: "https://hooks.example.com/in",
  events: ["task.created"],
};

async function seedApiToken(): Promise<string> {
  const id = crypto.randomUUID();
  await d1
    .prepare(
      `INSERT INTO api_token (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, createdAt)
       VALUES (?, ?, ?, 'Old', ?, 'cdn_pat_xxxx', '["task:read"]', 'all', 0)`
    )
    .bind(id, TEST_USER.id, workspaceId, `hash-${id}`)
    .run();
  return id;
}

const SECRET_CALLS: SecretCall[] = [
  {
    name: "API token create",
    method: "POST",
    path: () => `/api/workspaces/${workspaceId}/api-tokens`,
    body: { name: "CI", scopes: ["task:read"], projectScope: "all" },
    secret: (body) => body.token?.plaintext,
  },
  {
    name: "API token rotate",
    method: "POST",
    path: async () => `/api/workspaces/${workspaceId}/api-tokens/${await seedApiToken()}/rotate`,
    body: {},
    secret: (body) => body.token?.plaintext,
  },
  {
    name: "calendar feed create",
    method: "POST",
    path: () => `/api/workspaces/${workspaceId}/calendar-feed`,
    body: {},
    secret: (body) => body.url?.match(/cdn_cal_[\w-]+/)?.[0],
  },
  {
    name: "workspace webhook create",
    method: "POST",
    path: () => `/api/workspaces/${workspaceId}/webhooks`,
    body: newWebhook,
    secret: (body) => body.webhook?.secret,
  },
  {
    name: "workspace webhook secret regeneration",
    method: "PATCH",
    path: () => `/api/workspaces/${workspaceId}/webhooks/${workspaceWebhookId}`,
    body: { regenerateSecret: true },
    secret: (body) => body.webhook?.secret,
  },
  {
    name: "project webhook create",
    method: "POST",
    path: () => `/api/projects/${projectId}/webhooks`,
    body: newWebhook,
    secret: (body) => body.webhook?.secret,
  },
  {
    name: "project webhook secret regeneration",
    method: "PATCH",
    path: () => `/api/projects/${projectId}/webhooks/${projectWebhookId}`,
    body: { regenerateSecret: true },
    secret: (body) => body.webhook?.secret,
  },
];

const CREDENTIAL_TABLES = ["api_token", "calendar_feed_token", "webhook"];

async function send(method: string, url: string, body: unknown, key: string): Promise<Response> {
  return buildApp().request(url, {
    method,
    headers: { "Content-Type": "application/json", [IDEMPOTENCY_KEY_HEADER]: key },
    body: JSON.stringify(body),
  });
}

async function dumpTable(table: string): Promise<string> {
  const { results } = await d1.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  return JSON.stringify(results);
}

describe("one-time secrets and Idempotency-Key", () => {
  it.each(SECRET_CALLS)(
    "$name never stores its secret, and a retry is refused instead of minting another",
    async ({ method, path: target, body, secret }) => {
      const url = await target();
      const first = await send(method, url, body, "once");
      expect(first.ok).toBe(true);
      const plaintext = secret(await first.json<SecretBody>());
      expect(plaintext).toMatch(/^(cdn_(pat|cal)_[\w-]{43}|[0-9a-f]{64})$/);

      const stored = await dumpTable("idempotency_key");
      expect(stored).toContain('"key":"once"');
      expect(stored).not.toContain(plaintext);
      expect(first.headers.get("Cache-Control")).toBe("no-store");

      const credentials = await Promise.all(CREDENTIAL_TABLES.map(dumpTable));
      const retry = await send(method, url, body, "once");
      expect(retry.status).toBe(409);
      expect(await retry.json()).toMatchObject({
        code: WRITE_ERROR_CODES.idempotencyNotReplayable,
      });
      expect(await Promise.all(CREDENTIAL_TABLES.map(dumpTable))).toEqual(credentials);
    }
  );

  it.each([
    ["workspace", () => `/api/workspaces/${workspaceId}/webhooks/${workspaceWebhookId}`],
    ["project", () => `/api/projects/${projectId}/webhooks/${projectWebhookId}`],
  ])("a retried rename of a %s webhook still replays", async (_scope, url) => {
    const first = await send("PATCH", url(), { name: "Renamed" }, "rename");
    const retry = await send("PATCH", url(), { name: "Renamed" }, "rename");

    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBeNull();
    expect(retry.status).toBe(200);
    expect(retry.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBe("true");
    expect(await retry.json()).toEqual(await first.json());
  });
});

describe("0040_delete_stored_secrets", () => {
  async function runMigration(): Promise<void> {
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "0040_delete_stored_secrets.sql"),
      "utf-8"
    );
    await d1.prepare(sql).run();
  }

  async function storeRow(key: string, url: string, responseBody: string | null): Promise<void> {
    await d1
      .prepare(
        `INSERT INTO idempotency_key (userId, key, method, path, fingerprint, status, responseBody, createdAt)
         VALUES (?, ?, 'POST', ?, 'f', ?, ?, ?)`
      )
      .bind(
        TEST_USER.id,
        key,
        url,
        responseBody === null ? null : 200,
        responseBody,
        Math.floor(Date.now() / 1000)
      )
      .run();
  }

  async function storedKeys(): Promise<string[]> {
    const { results } = await d1
      .prepare("SELECT key FROM idempotency_key ORDER BY key")
      .all<{ key: string }>();
    return results.map((row) => row.key);
  }

  const hook = { id: "w", name: "Hook", url: "https://hooks.example.com/in" };
  const feedUrl = "https://cadence.example.com/api/calendar/feed/cdn_cal_abc";

  it("deletes stored secrets of every kind, however many, and keeps every other row", async () => {
    await Promise.all([
      ...Array.from({ length: 20 }, (_, i) =>
        storeRow(
          `pat-${i}`,
          "/api/workspaces/w/api-tokens",
          JSON.stringify({ token: { id: "t", plaintext: `cdn_pat_${i}` } })
        )
      ),
      storeRow("feed", "/api/workspaces/w/calendar-feed", JSON.stringify({ url: feedUrl })),
      storeRow(
        "hook-create",
        "/api/workspaces/w/webhooks",
        JSON.stringify({ webhook: { ...hook, secret: "ab12" } })
      ),
      storeRow(
        "hook-regenerate",
        "/api/projects/p/webhooks/w",
        JSON.stringify({ webhook: { ...hook, secret: "cd34" } })
      ),
    ]);

    const kept: [string, string, string | null][] = [
      ["comment", "/api/tasks/t/comments", JSON.stringify({ comment: { content: feedUrl } })],
      ["empty-body", "/api/tasks/t", ""],
      ["feed-delete", "/api/workspaces/w/calendar-feed", '{"ok":true}'],
      ["hook-rename", "/api/workspaces/w/webhooks/w", JSON.stringify({ webhook: hook })],
      ["not-an-object", "/api/x", "[1]"],
      ["pending", "/api/workspaces/w/api-tokens", null],
      ["task", "/api/projects/p/tasks", '{"task":{"id":"t"}}'],
      ["token-revoke", "/api/workspaces/w/api-tokens/t", '{"ok":true}'],
    ];
    await Promise.all(kept.map((row) => storeRow(...row)));

    await runMigration();

    expect(await storedKeys()).toEqual(kept.map(([key]) => key));
  });

  it("leaves a completed ordinary write replayable", async () => {
    const url = `/api/workspaces/${workspaceId}/webhooks/${workspaceWebhookId}`;
    await send("PATCH", url, { name: "Before" }, "ordinary");
    await runMigration();
    const retry = await send("PATCH", url, { name: "Before" }, "ordinary");

    expect(retry.status).toBe(200);
    expect(retry.headers.get(IDEMPOTENT_REPLAYED_HEADER)).toBe("true");
  });
});
