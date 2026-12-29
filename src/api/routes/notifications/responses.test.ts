/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedNotification,
  seedUser,
} from "../../test-utils";
import notificationRoutes from "./notifications.routes";

const READER = makeTestUser("reader", "Reader");
const ACTOR = makeTestUser("actor", "Actor");

const send = {} as Record<"owner", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let d1: D1Database;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1, READER);
  await seedUser(d1, ACTOR);
  await seedNotification(d1, READER.id, { title: "From someone", body: "Hi", actorId: ACTOR.id });
  await seedNotification(d1, READER.id, { type: "invitation_received", read: true });
  send.owner = documentedApi(notificationRoutes, fakeAuth(d1, READER));
});

afterAll(async () => {
  await dispose();
});

const mine = async () => ({ params: { id: await seedNotification(d1, READER.id) } });

describe("notification replies are as declared", () => {
  itRepliesAsDeclared({
    routes: notificationRoutes,
    send,
    cases: [
      [
        "GET /notifications 200",
        "from someone and from nobody",
        () => ({ query: "limit=2" }),
        { notifications: [{}, {}], nextCursor: expect.any(String) as string },
      ],
      [
        "GET /notifications 400",
        "for a limit of 101",
        () => ({ query: "limit=101" }),
        { error: "Validation failed", details: [{ path: "limit" }] },
      ],
      [
        "GET /notifications/unread-count 200",
        "for the caller",
        () => ({}),
        { count: expect.any(Number) as number },
      ],
      ["PATCH /notifications/{id}/read 200", "for your own", mine, { ok: true }],
      ["DELETE /notifications/{id} 200", "for your own", mine, { ok: true }],
      ["POST /notifications/mark-all-read 200", "for the caller", () => ({}), { ok: true }],
    ],
  });
});
