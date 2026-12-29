/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  requestFor,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
} from "../../test-utils";
import calendarRoutes from "./calendar.routes";

const OWNER = makeTestUser("owner", "Owner");
const HURRIED = makeTestUser("hurried", "Hurried");

const STATUS = "GET /workspaces/{workspaceId}/calendar-feed";
const CREATE = "POST /workspaces/{workspaceId}/calendar-feed";
const REVOKE = "DELETE /workspaces/{workspaceId}/calendar-feed";
const FEED = "GET /calendar/feed/{token}";

const send = {} as Record<"owner" | "hurried", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let here: { workspaceId: string; token: string };

beforeAll(async () => {
  const { d1, ...db } = await createTestD1();
  dispose = db.dispose;
  for (const user of [OWNER, HURRIED]) await seedUser(d1, user);

  const env = { TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER, BETTER_AUTH_URL: "http://localhost" };
  send.owner = documentedApi(calendarRoutes, fakeAuth(d1, OWNER, { env }));
  send.hurried = documentedApi(calendarRoutes, fakeAuth(d1, HURRIED, { env }));

  const workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id);
  const minted = await send.owner<{ url: string }>(requestFor(CREATE, { params: { workspaceId } }));
  here = { workspaceId, token: minted.body.url.split("/").at(-1)! };
});

afterAll(async () => {
  await dispose();
});

describe("calendar replies are as declared", () => {
  itRepliesAsDeclared<"owner" | "hurried">({
    routes: calendarRoutes,
    send,
    here: () => here,
    cases: [
      [`${STATUS} 200`, "with a feed", () => ({}), { exists: true }],
      [`${FEED} 200`, "for a live feed", () => ({})],
      [`${CREATE} 201`, "in place of the last one", () => ({})],
      [`${REVOKE} 200`, "for a live feed", () => ({}), { ok: true }],
    ],
    limits: {
      as: "hurried",
      params: { token: "cdn_cal_spent" },
      shared: [
        [[`${STATUS} 429`, `${CREATE} 429`, `${REVOKE} 429`], 20],
        [[`${FEED} 429`], 30],
      ],
    },
  });
});
