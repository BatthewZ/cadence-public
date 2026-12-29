/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createDb } from "../../../db";
import { type ApiToken, apiToken } from "../../../db/schema";
import {
  createTestD1,
  documentedApi,
  fakeAuth,
  fakePat,
  itRepliesAsDeclared,
  makeTestUser,
  type ReplyCase,
  requestFor,
  sampleUnsplashPayload,
  seedComment,
  seedInvitation,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskGroup,
  seedTeam,
  seedTeamMember,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
} from "../../test-utils";
import { makeExportFile, makeGroup, makeProject, makeTask, makeUser } from "./import/test-fixtures";
import workspaceRoutes from "./workspaces.routes";

const OWNER = makeTestUser("owner", "Owner");
const MEMBER = makeTestUser("member", "Member");
const LEAVING = makeTestUser("leaving", "Leaving");
const HURRIED = makeTestUser("hurried", "Hurried");
const DAY_MS = 24 * 60 * 60 * 1000;

type Sender = "owner" | "member" | "hurried";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;
let d1: D1Database;
let dispose: () => Promise<void>;
let here: { workspaceId: string; userId: string; tokenId: string };
let emptyWorkspaceId: string;

async function newToken(columns: Partial<ApiToken> = {}) {
  const id = crypto.randomUUID();
  const row = fakePat({ userId: OWNER.id, workspaceId: here.workspaceId, ...columns });
  await createDb(d1)
    .insert(apiToken)
    .values({ ...row, id, tokenHash: id });
  return id;
}

async function seedFullWorkspace() {
  const workspaceId = await seedWorkspace(d1, OWNER.id, { name: "Kite Club", slug: "kite-club" });
  await seedWorkspaceMember(d1, workspaceId, MEMBER.id);
  await seedWorkspaceMember(d1, workspaceId, LEAVING.id);
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id, "admin");

  const projectId = await seedProject(d1, workspaceId, {
    name: "Kites",
    budget: 5000,
    coverUnsplash: sampleUnsplashPayload(),
  });
  await seedProjectMember(d1, projectId, MEMBER.id);
  await seedLabel(d1, projectId, "wind");
  const taskId = await seedTask(d1, projectId, await seedTaskGroup(d1, projectId), {
    title: "Fly",
    assigneeId: MEMBER.id,
    dueDate: new Date("2030-01-01T00:00:00.000Z"),
  });
  await seedSubtask(d1, taskId);
  await seedComment(d1, taskId, OWNER.id);
  await seedTeamMember(d1, await seedTeam(d1, workspaceId), MEMBER.id, "lead");
  await seedWebhook(d1, workspaceId, { projectId });
  await seedInvitation(d1, workspaceId, { invitedBy: OWNER.id });
  return workspaceId;
}

beforeAll(async () => {
  vi.stubGlobal("caches", {});
  ({ d1, dispose } = await createTestD1());
  for (const user of [OWNER, MEMBER, LEAVING, HURRIED]) await seedUser(d1, user);
  const workspaceId = await seedFullWorkspace();
  emptyWorkspaceId = await seedWorkspace(d1, OWNER.id, { slug: "empty" });
  here = { workspaceId, userId: MEMBER.id, tokenId: "" };
  here.tokenId = await newToken();

  const env = { TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER };
  const as = (user: typeof OWNER) => documentedApi(workspaceRoutes, fakeAuth(d1, user, { env }));
  send.owner = as(OWNER);
  send.member = as(MEMBER);
  send.hurried = as(HURRIED);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

const aString = expect.any(String) as string;
const aNumber = expect.any(Number) as number;

const FRESHNESS = "GET /workspaces/{workspaceId}/freshness";
const EXPORT = "GET /workspaces/{workspaceId}/export";
const IMPORT = "POST /workspaces/{workspaceId}/import";
const TOKENS = "GET /workspaces/{workspaceId}/api-tokens";
const MINT = "POST /workspaces/{workspaceId}/api-tokens";
const TOKEN = "GET /workspaces/{workspaceId}/api-tokens/{tokenId}";
const ROTATE = "POST /workspaces/{workspaceId}/api-tokens/{tokenId}/rotate";
const REVOKE = "DELETE /workspaces/{workspaceId}/api-tokens/{tokenId}";

function importWithOneBadProjectAndAStranger() {
  const group = makeGroup();
  const stranger = makeUser("stranger", "stranger@example.com", "Stranger");
  const good = makeProject({
    name: "Good",
    taskGroups: [group],
    tasks: [makeTask(group.id, { assigneeRef: stranger.ref })],
  });
  const bad = makeProject({
    name: "Bad",
    taskGroups: [makeGroup({ position: "a0" }), makeGroup({ position: "a0" })],
  });
  const body = new FormData();
  const content = JSON.stringify(makeExportFile({ users: [stranger], projects: [good, bad] }));
  body.set("file", new File([content], "export.json"));
  return { params: { workspaceId: emptyWorkspaceId }, body };
}

const cases: ReplyCase<Sender>[] = [
  [
    "GET /workspaces 200",
    "with the caller's role",
    () => ({ as: "member" }),
    { workspaces: [{ slug: "kite-club", role: "member", memberCount: aNumber, theme: null }] },
  ],
  [
    "POST /workspaces 201",
    "without a description",
    () => ({ as: "member", body: { name: "Boats", slug: "boats" } }),
    { workspace: { name: "Boats", description: null, ownerId: MEMBER.id } },
  ],
  [
    "GET /workspaces/{workspaceId} 200",
    "with the policy's defaults",
    () => ({ as: "member" }),
    { workspace: { policy: { allowMemberProjectCreation: true }, memberCount: aNumber } },
  ],
  [
    `${FRESHNESS} 200`,
    "with nothing to date",
    () => ({ params: { workspaceId: emptyWorkspaceId } }),
    { freshness: { projects: null, tasks: null, projectCount: 0, taskCount: 0 } },
  ],
  [
    "PATCH /workspaces/{workspaceId} 200",
    "with a policy setting and a theme",
    () => ({
      params: { workspaceId: emptyWorkspaceId },
      body: { theme: "noir", policy: { allowMemberProjectCreation: false } },
    }),
    { workspace: { theme: "noir", policy: { allowMemberProjectCreation: false } } },
  ],
  [
    "DELETE /workspaces/{workspaceId} 200",
    "for the owner",
    async () => ({ params: { workspaceId: await seedWorkspace(d1, OWNER.id) } }),
    { ok: true },
  ],
  [
    `${EXPORT} 200`,
    "with every section filled",
    () => ({}),
    {
      exportedBy: OWNER.email,
      workspace: { slug: "kite-club" },
      teams: [{ members: [{ userRef: MEMBER.id, role: "lead" }] }],
      webhooks: [{ events: ["task.created"] }],
      invitations: [{ status: "pending" }],
      projects: [
        { name: "Kites", labels: [{}], tasks: [{ title: "Fly", subtasks: [{}], comments: [{}] }] },
      ],
    },
  ],
  [
    `${IMPORT} 200`,
    "with one project that fails and someone unknown",
    importWithOneBadProjectAndAStranger,
    {
      dryRun: false,
      sourceFormat: "cadence",
      counts: { projects: 1, tasks: 1 },
      unmatchedUsers: [{ email: "stranger@example.com", taskCount: 1 }],
      failedProjects: [{ name: "Bad", error: aString }],
    },
  ],
  [
    "GET /workspaces/{workspaceId}/members 200",
    "with profiles",
    () => ({ as: "member" }),
    { members: expect.arrayContaining([expect.objectContaining({ role: "owner" })]) as object[] },
  ],
  [
    "PATCH /workspaces/{workspaceId}/members/{userId} 200",
    "for the owner",
    () => ({ params: { userId: LEAVING.id }, body: { role: "admin" } }),
    { member: { role: "admin", invitedBy: null } },
  ],
  [
    "PATCH /workspaces/{workspaceId}/members/{userId} 400",
    "for the owner role",
    () => ({ body: { role: "owner" } }),
    { error: "Validation failed", details: [{ path: "role" }] },
  ],
  [
    "DELETE /workspaces/{workspaceId}/members/{userId} 200",
    "for the owner",
    () => ({ params: { userId: LEAVING.id } }),
    { ok: true },
  ],
  [
    `${TOKENS} 200`,
    "with revoked ones on request",
    async () => {
      await newToken({ userId: MEMBER.id, revokedAt: new Date(), lastUsedAt: new Date() });
      return { as: "member", query: "includeRevoked=true" };
    },
    { tokens: [{ userId: MEMBER.id, status: "revoked", revokedAt: aString }] },
  ],
  [
    `${MINT} 201`,
    "limited to one project",
    async () => ({
      body: {
        name: "Deploys",
        scopes: ["task:read"],
        projectScope: "selected",
        projectIds: [await seedProject(d1, here.workspaceId)],
      },
    }),
    { token: { status: "active", projectIds: [aString], plaintext: aString } },
  ],
  [
    `${TOKEN} 200`,
    "for its owner",
    () => ({}),
    { token: { userId: OWNER.id, status: "active", projectIds: null } },
  ],
  [
    `${ROTATE} 201`,
    "for its owner",
    async () => ({ params: { tokenId: await newToken() } }),
    { token: { status: "active", plaintext: aString } },
  ],
  [
    `${ROTATE} 404`,
    "for no such token",
    () => ({ params: { tokenId: "gone" } }),
    { error: "API token not found" },
  ],
  [
    `${ROTATE} 409`,
    "for an expired one",
    async () => ({
      params: { tokenId: await newToken({ expiresAt: new Date(Date.now() - DAY_MS) }) },
    }),
    { error: "This token has expired. Create a new one instead" },
  ],
  [
    `${REVOKE} 200`,
    "for its owner",
    async () => ({ params: { tokenId: await newToken() } }),
    { ok: true },
  ],
];

describe("workspace, member and API token replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: workspaceRoutes,
    send,
    here: () => here,
    cases,
    limits: {
      as: "hurried",
      params: { tokenId: "gone" },
      shared: [
        [[`${EXPORT} 429`], 5],
        [[`${IMPORT} 429`], 10],
        [[TOKENS, MINT, TOKEN, ROTATE, REVOKE].map((route) => `${route} 429`), 20],
      ],
    },
  });

  it("keeps token replies out of caches", async () => {
    const { response } = await send.member(requestFor(TOKENS, { params: here }));
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("dates projects and tasks in seconds, and the workspace in milliseconds", async () => {
    const { body } = await send.owner<{ freshness: Record<string, number> }>(
      requestFor(FRESHNESS, { params: here })
    );
    const { workspace, projects, tasks } = body.freshness;
    for (const ms of [workspace, projects * 1000, tasks * 1000]) {
      expect(Math.abs(ms - Date.now())).toBeLessThan(600_000);
    }
  });
});
