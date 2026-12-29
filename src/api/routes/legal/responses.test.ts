/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe } from "vitest";

import { CURRENT_TOS_VERSION } from "../../../shared/constants/legal";
import {
  createTestD1,
  documentedApi,
  fakeAuth,
  fakePat,
  itRepliesAsDeclared,
  seedUser,
  TEST_USER,
} from "../../test-utils";
import legalRoutes from "./legal.routes";

const STATUS = "GET /legal/tos-status";
const ACCEPT = "POST /legal/accept-tos";

type Sender = "owner" | "unscopedToken";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;
let dispose: () => Promise<void>;

beforeAll(async () => {
  let d1: D1Database;
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  const apiToken = fakePat({ scopes: "[]" });
  send.owner = documentedApi(legalRoutes, fakeAuth(d1));
  send.unscopedToken = documentedApi(legalRoutes, fakeAuth(d1, TEST_USER, { apiToken }));
});

afterAll(async () => {
  await dispose();
});

const currentVersion = CURRENT_TOS_VERSION;
const accept = (tosVersion?: string) => () =>
  ({ as: "unscopedToken", body: { tosVersion } }) as const;

describe("Terms of Service replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: legalRoutes,
    send,
    cases: [
      [
        `${ACCEPT} 400`,
        "without a version",
        accept(),
        { error: "Validation failed", details: [{ path: "tosVersion" }] },
      ],
      [
        `${ACCEPT} 400`,
        "for a version that isn't current",
        accept("0.1"),
        { error: "Version mismatch: please accept the current Terms of Service" },
      ],
      [`${STATUS} 200`, "before accepting", () => ({}), { accepted: false, currentVersion }],
      [`${ACCEPT} 200`, "for the current version", accept(currentVersion), { accepted: true }],
      [`${ACCEPT} 200`, "for a second time", accept(currentVersion), { accepted: true }],
      [`${STATUS} 200`, "after accepting", () => ({}), { accepted: true, currentVersion }],
    ],
  });
});
