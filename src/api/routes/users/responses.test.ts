/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, expect, it } from "vitest";

import { createDb } from "../../../db";
import { apiToken } from "../../../db/schema";
import { generateApiToken } from "../../lib/api-tokens";
import { authSessionMiddleware } from "../../middleware/auth";
import {
  createTestD1,
  documentedApi,
  fakeEnv,
  fakePat,
  requestFor,
  seedUser,
  seedWorkspace,
  TEST_TOKEN_HASH_PEPPER,
  TEST_USER,
} from "../../test-utils";
import userRoutes from "./users.routes";

let d1: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
});

afterAll(async () => {
  await dispose();
});

it("GET /me 200 names the person a token without scopes acts as", async () => {
  const { plaintext, hash } = await generateApiToken(TEST_TOKEN_HASH_PEPPER);
  const workspaceId = await seedWorkspace(d1, TEST_USER.id);
  await createDb(d1)
    .insert(apiToken)
    .values(fakePat({ workspaceId, tokenHash: hash, scopes: "[]" }));
  const request = requestFor("GET /me 200");
  request.headers.set("Authorization", `Bearer ${plaintext}`);

  const send = documentedApi(userRoutes, (c, next) =>
    fakeEnv(d1)(c, async () => {
      await authSessionMiddleware(c, next);
    })
  );
  expect(await send(request)).toMatchObject({
    status: 200,
    body: { user: { id: TEST_USER.id, name: TEST_USER.name, email: TEST_USER.email, image: null } },
  });
});
