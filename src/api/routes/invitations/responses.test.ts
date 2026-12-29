/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedInvitation,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import invitationRoutes from "./invitations.routes";

const OWNER = makeTestUser("owner", "Owner");
const HURRIED = makeTestUser("hurried", "Hurried");
const INVITED = makeTestUser("invited", "Invited");
const DAY_MS = 24 * 60 * 60 * 1000;

type Sender = "owner" | "hurried" | "invited";
const send = {} as Record<Sender, ReturnType<typeof documentedApi>>;
let d1: D1Database;
let dispose: () => Promise<void>;
let here: { workspaceId: string; id: string; token: string };

const invite = async (workspaceId: string, options: Parameters<typeof seedInvitation>[2] = {}) => {
  const token = crypto.randomUUID();
  const id = await seedInvitation(d1, workspaceId, { invitedBy: OWNER.id, token, ...options });
  return { token, id };
};

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const user of [OWNER, HURRIED, INVITED]) await seedUser(d1, user);
  const workspaceId = await seedWorkspace(d1, OWNER.id, { name: "Kite Club" });
  await seedWorkspaceMember(d1, workspaceId, HURRIED.id, "admin");
  here = { workspaceId, ...(await invite(workspaceId, { email: INVITED.email })) };

  const env = { BETTER_AUTH_URL: "https://cadence.example.com" };
  const as = (user: typeof OWNER) => documentedApi(invitationRoutes, fakeAuth(d1, user, { env }));
  send.owner = as(OWNER);
  send.hurried = as(HURRIED);
  send.invited = as(INVITED);
});

afterAll(async () => {
  await dispose();
});

const CREATE = "POST /workspaces/{workspaceId}/invitations";
const LOOK_UP = "GET /invitations/{token}";
const ACCEPT = "POST /invitations/accept";

describe("invitation replies are as declared", () => {
  itRepliesAsDeclared<Sender>({
    routes: invitationRoutes,
    send,
    here: () => here,
    cases: [
      [
        `${CREATE} 201`,
        "with the address as stored",
        () => ({ body: { email: " Alice@Example.com " } }),
        { invitation: { email: "alice@example.com", role: "member", status: "pending" } },
      ],
      [
        `${CREATE} 400`,
        "for the owner role",
        () => ({ body: { email: "carol@example.com", role: "owner" } }),
        { error: "Validation failed", details: [{ path: "role" }] },
      ],
      [
        "GET /workspaces/{workspaceId}/invitations 200",
        "with pending ones",
        () => ({}),
        {
          invitations: expect.arrayContaining([
            expect.objectContaining({ email: INVITED.email }),
          ]) as object[],
        },
      ],
      [
        "GET /workspaces/{workspaceId}/invitations/{id}/link 200",
        "for a pending one",
        () => ({}),
        { url: expect.stringMatching(/^https:\/\/cadence\.example\.com\/invite\/.+/) as string },
      ],
      [
        "DELETE /workspaces/{workspaceId}/invitations/{id} 200",
        "for an accepted one",
        async () => ({
          params: { id: (await invite(here.workspaceId, { status: "accepted" })).id },
        }),
        { ok: true },
      ],
      [
        "GET /invitations/pending 200",
        "for the invited person",
        () => ({ as: "invited" }),
        {
          invitations: [
            { role: "member", workspace: { name: "Kite Club" }, invitedBy: { name: "Owner" } },
          ],
        },
      ],
      [
        `${LOOK_UP} 200`,
        "for a pending one",
        () => ({}),
        { invitation: { email: INVITED.email, workspace: { name: "Kite Club" } } },
      ],
      [
        `${LOOK_UP} 400`,
        "for an expired one",
        async () => ({
          params: await invite(here.workspaceId, { expiresAt: new Date(Date.now() - DAY_MS) }),
        }),
        { error: "Invitation has expired" },
      ],
      [
        `${ACCEPT} 200`,
        "for the invited person",
        () => ({ as: "invited", body: { token: here.token } }),
        { ok: true, workspaceId: expect.any(String) as string },
      ],
    ],
    limits: {
      as: "hurried",
      params: { token: "gone" },
      shared: [
        [[`${CREATE} 429`], 20],
        [[`${LOOK_UP} 429`], 10],
        [[`${ACCEPT} 429`], 10],
      ],
    },
  });
});
