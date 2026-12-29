/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, expect, it } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  jsonRequest,
  seedNotification,
  seedUser,
  TEST_USER,
} from "../../test-utils";
import notificationRoutes from "./notifications.routes";

let d1: D1Database;
let dispose: () => Promise<void>;

const NEWER = new Date("2026-03-11T09:00:05Z");
const TIED = new Date("2026-03-11T09:00:04Z");
const OLDER = new Date("2026-03-11T09:00:03Z");
const TIED_NEWEST_FIRST = ["tied-4", "tied-3", "tied-2", "tied-1"];

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  await seedNotification(d1, TEST_USER.id, { id: "newer", createdAt: NEWER });
  for (const id of ["tied-3", "tied-1", "tied-4", "tied-2"]) {
    await seedNotification(d1, TEST_USER.id, { id, createdAt: TIED });
  }
  await seedNotification(d1, TEST_USER.id, { id: "older", createdAt: OLDER });
});

afterAll(async () => {
  await dispose();
});

type Page = { notifications: { id: string }[]; nextCursor: string | null };

async function readPage(query: Record<string, string>) {
  const send = documentedApi(notificationRoutes, fakeAuth(d1));
  const search = new URLSearchParams(query);
  const { body } = await send<Page>(jsonRequest("GET", `/notifications?${search}`));
  return { ids: body.notifications.map((n) => n.id), nextCursor: body.nextCursor };
}

it.each(["1", "2", "3", "4", "5"])(
  "shows every notification once when some share a second, %s to a page",
  async (limit) => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await readPage({ limit, ...(cursor && { cursor }) });
      seen.push(...page.ids);
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["newer", ...TIED_NEWEST_FIRST, "older"]);
  }
);

it("still accepts the date-only cursors handed out before", async () => {
  const page = await readPage({ cursor: NEWER.toISOString() });
  expect(page.ids).toEqual([...TIED_NEWEST_FIRST, "older"]);
});

it("starts from the newest when the cursor is unreadable", async () => {
  expect((await readPage({ cursor: "yesterday|" })).ids[0]).toBe("newer");
});
