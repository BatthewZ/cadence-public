/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import searchRoutes from "./search.routes";

const OWNER = makeTestUser("owner", "Owner");
const HURRIED = makeTestUser("hurried", "Hurried");
const SEARCH = "GET /workspaces/{workspaceId}/search";

const send = {} as Record<"owner" | "hurried", ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;
let here: { workspaceId: string };

beforeAll(async () => {
  let d1: D1Database;
  ({ d1, dispose } = await createTestD1());
  for (const user of [OWNER, HURRIED]) await seedUser(d1, user);
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id);
  here = { workspaceId };
  const plain = await seedProject(d1, workspaceId, { name: "Kite plans" });
  await seedProject(d1, workspaceId, {
    name: "Old kites",
    description: "Retired",
    icon: "🪁",
    status: "archived",
  });
  const group = await seedTaskGroup(d1, plain);
  await seedTask(d1, plain, group, { title: "Buy a kite", priority: "high" });
  await seedTask(d1, plain, group, { title: "Fly the kite", completed: true });

  send.owner = documentedApi(searchRoutes, fakeAuth(d1, OWNER));
  send.hurried = documentedApi(searchRoutes, fakeAuth(d1, HURRIED));
});

afterAll(async () => {
  await dispose();
});

describe("search replies are as declared", () => {
  itRepliesAsDeclared<"owner" | "hurried">({
    routes: searchRoutes,
    send,
    here: () => here,
    cases: [
      [
        `${SEARCH} 200`,
        "with archived projects and completed tasks too",
        () => ({ query: "q=kite" }),
        { projects: [{}, {}], tasks: [{}, {}] },
      ],
      [
        `${SEARCH} 400`,
        "without a term",
        () => ({}),
        { error: "Validation failed", details: [{ path: "q" }] },
      ],
    ],
    limits: { as: "hurried", shared: [[[`${SEARCH} 429`], 60]] },
  });
});
