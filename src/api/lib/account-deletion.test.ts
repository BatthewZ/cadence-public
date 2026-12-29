/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import type { AppBindings } from "../env";
import {
  createTestD1,
  seedProject,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
} from "../test-utils";
import { createAuth, resetAuthCache } from "./auth";

vi.mock("./email", () => ({ createEmailService: () => ({ send: () => Promise.resolve() }) }));

const ORIGIN = "http://localhost:8787";
const LEAVER = { name: "Leaver", email: "leaver@example.com", password: "correct horse battery" };

let d1: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
});

afterAll(() => dispose());

beforeEach(() => resetAuthCache());

function post(path: string, body: object, cookie = ""): Promise<Response> {
  const auth = createAuth({
    DB: d1,
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-for-better-auth",
    BETTER_AUTH_URL: ORIGIN,
  } as AppBindings);
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie },
      body: JSON.stringify(body),
    })
  );
}

async function signUpAndIn(): Promise<{ userId: string; cookie: string }> {
  await post("/sign-up/email", LEAVER);
  await d1.prepare("UPDATE user SET emailVerified = 1 WHERE email = ?").bind(LEAVER.email).run();
  const signedIn = await post("/sign-in/email", LEAVER);
  expect(signedIn.status).toBe(200);
  const { user } = await signedIn.json<{ user: { id: string } }>();
  const cookie = signedIn.headers
    .getSetCookie()
    .map((header) => header.split(";")[0])
    .join("; ");
  return { userId: user.id, cookie };
}

async function seedTaskIn(workspaceId: string, assigneeId: string): Promise<string> {
  const projectId = await seedProject(d1, workspaceId);
  const groupId = await seedTaskGroup(d1, projectId);
  return seedTask(d1, projectId, groupId, { assigneeId });
}

const idsIn = async (table: "user" | "workspace" | "task") =>
  (await d1.prepare(`SELECT id FROM ${table}`).all<{ id: string }>()).results.map(({ id }) => id);

it("deleting an account removes its workspaces with their tasks, and leaves other people's", async () => {
  const { userId, cookie } = await signUpAndIn();
  await seedUser(d1, TEST_USER);
  await seedTaskIn(await seedWorkspace(d1, userId), userId);
  const teammates = await seedWorkspace(d1, TEST_USER.id);
  await seedWorkspaceMember(d1, teammates, userId);
  const teammatesTask = await seedTaskIn(teammates, userId);

  const deleted = await post("/delete-user", {}, cookie);

  expect(deleted.status).toBe(200);
  expect(await idsIn("user")).toEqual([TEST_USER.id]);
  expect(await idsIn("workspace")).toEqual([teammates]);
  expect(await idsIn("task")).toEqual([teammatesTask]);
});
