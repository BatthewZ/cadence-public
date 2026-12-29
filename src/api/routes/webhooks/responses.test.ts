/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  installFetchSpy,
  itRepliesAsDeclared,
  makeTestUser,
  seedProject,
  seedUser,
  seedWebhook,
  seedWebhookDelivery,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import webhookRoutes from "./webhooks.routes";

const OWNER = makeTestUser("owner", "Owner");
const HURRIED = makeTestUser("hurried", "Hurried");

const LIST = "GET /workspaces/{workspaceId}/webhooks";
const CREATE = "POST /workspaces/{workspaceId}/webhooks";
const GET = "GET /workspaces/{workspaceId}/webhooks/{webhookId}";
const UPDATE = "PATCH /workspaces/{workspaceId}/webhooks/{webhookId}";
const DELETE = "DELETE /workspaces/{workspaceId}/webhooks/{webhookId}";
const TEST = "POST /workspaces/{workspaceId}/webhooks/{webhookId}/test";

const send = {} as Record<"owner" | "hurried", ReturnType<typeof documentedApi>>;
let d1: D1Database;
let dispose: () => Promise<void>;
let restoreFetch: () => void;
let here: { workspaceId: string; webhookId: string };

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  ({ restore: restoreFetch } = installFetchSpy());
  for (const user of [OWNER, HURRIED]) await seedUser(d1, user);

  const workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id, "admin");
  const projectId = await seedProject(d1, workspaceId);
  const { id: webhookId } = await seedWebhook(d1, workspaceId, { name: "Wind", projectId });
  await seedWebhookDelivery(d1, webhookId, { createdAt: new Date("2026-01-02") });
  await seedWebhookDelivery(d1, webhookId, {
    success: false,
    statusCode: null,
    response: null,
    nextRetryAt: new Date("2026-01-01T00:01:00Z"),
    createdAt: new Date("2026-01-01"),
  });
  here = { workspaceId, webhookId };
  send.owner = documentedApi(webhookRoutes, fakeAuth(d1, OWNER));
  send.hurried = documentedApi(webhookRoutes, fakeAuth(d1, HURRIED));
});

afterAll(async () => {
  restoreFetch();
  await dispose();
});

const newWebhook = async (options?: Parameters<typeof seedWebhook>[2]) => ({
  webhookId: (await seedWebhook(d1, here.workspaceId, options)).id,
});

describe("webhook replies are as declared", () => {
  itRepliesAsDeclared<"owner" | "hurried">({
    routes: webhookRoutes,
    send,
    here: () => here,
    cases: [
      [
        `${CREATE} 201`,
        "for the whole workspace",
        () => ({
          body: {
            name: "Kites",
            url: "https://example.com/kites",
            events: ["workspace.member_joined"],
          },
        }),
        {
          webhook: {
            name: "Kites",
            projectId: null,
            events: '["workspace.member_joined"]',
            secret: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
          },
        },
      ],
      [
        `${LIST} 200`,
        "with every webhook",
        () => ({}),
        {
          webhooks: expect.arrayContaining([expect.objectContaining({ name: "Wind" })]) as object[],
        },
      ],
      [
        `${GET} 200`,
        "with its deliveries, newest first",
        () => ({}),
        {
          webhook: { name: "Wind" },
          deliveries: [
            { success: true, statusCode: 200, nextRetryAt: null },
            { success: false, statusCode: null, nextRetryAt: "2026-01-01T00:01:00.000Z" },
          ],
        },
      ],
      [
        `${UPDATE} 200`,
        "turning it on again",
        async () => ({
          params: await newWebhook({ active: false, consecutiveFailures: 10 }),
          body: { active: true, name: "Again" },
        }),
        { webhook: { name: "Again", active: true, consecutiveFailures: 0 } },
      ],
      [
        `${UPDATE} 400`,
        "for an empty name",
        () => ({ body: { name: "" } }),
        { error: "Validation failed", details: [{ path: "name" }] },
      ],
      [
        `${UPDATE} 400`,
        "for a project of another workspace",
        () => ({ body: { projectId: crypto.randomUUID() } }),
        { error: "Project not found in this workspace" },
      ],
      [`${DELETE} 204`, "for a webhook", async () => ({ params: await newWebhook() })],
      [
        `${TEST} 200`,
        "for a webhook that is turned off",
        async () => ({ params: await newWebhook({ active: false }) }),
        { delivery: { success: true, statusCode: 200, response: "{}" } },
      ],
    ],
    limits: {
      as: "hurried",
      params: { webhookId: "gone" },
      shared: [
        [[`${LIST} 429`, `${GET} 429`], 60],
        [[`${CREATE} 429`, `${UPDATE} 429`, `${DELETE} 429`], 20],
        [[`${TEST} 429`], 5],
      ],
    },
  });
});
