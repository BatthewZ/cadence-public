/// <reference types="@cloudflare/workers-types" />
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createDb } from "../../../db";
import { acceptInvitationSchema, createInvitationSchema } from "../../../shared/schemas/invitation";
import type { AppBindings, AppEnv } from "../../env";
import type { EmailMessage, EmailSendResult } from "../../lib/email/types";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  fakeEnv,
  jsonRequest,
  seedInvitation,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  TEST_USER_2,
  type TestUserFixture,
} from "../../test-utils";
const mockEmailSend = vi.fn<(msg: EmailMessage) => Promise<EmailSendResult>>(() =>
  Promise.resolve({ id: "test-email-id" })
);
vi.mock("../../lib/email", () => ({
  createEmailService: vi.fn(() => ({ send: mockEmailSend })),
}));

import {
  acceptInvitation,
  createInvitation,
  getInvitation,
  getInvitationLink,
  listInvitations,
  listMyPendingInvitations,
  revokeInvitation,
} from "./invitations.handlers";

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;

const env = {
  BETTER_AUTH_URL: "https://cadence.example.com",
  EMAIL_FROM: "noreply@cadence.example.com",
} as AppBindings;

beforeEach(() => {
  mockEmailSend.mockClear();
  mockEmailSend.mockImplementation(() => Promise.resolve({ id: "test-email-id" }));
});

beforeAll(async () => {
  const result = await createTestD1();
  d1 = result.d1;
  dispose = result.dispose;
  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
});

afterAll(async () => {
  await dispose();
});

describe("createInvitation", () => {
  function buildApp(user: typeof TEST_USER | typeof TEST_USER_2 = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, user, {
        workspaceMembership: { id: "wm-1", role: "owner" },
      })
    );
    app.post(
      "/workspaces/:workspaceId/invitations",
      validateBody(createInvitationSchema),
      createInvitation
    );
    return app;
  }

  it("creates an invitation and returns 201 without disclosing the token", async () => {
    const app = buildApp();
    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
      email: "newuser@example.com",
      role: "member",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(201);
    const body = await res.json<{ invitation: Record<string, unknown> }>();
    expect(body.invitation).toBeDefined();
    expect(body.invitation.email).toBe("newuser@example.com");
    expect(body.invitation.role).toBe("member");
    expect(body.invitation.status).toBe("pending");
    expect(body.invitation.workspaceId).toBe(workspaceId);

    expect(body.invitation).not.toHaveProperty("token");

    const row = await d1
      .prepare("SELECT token FROM invitation WHERE id = ?")
      .bind(body.invitation.id as string)
      .first<{ token: string }>();
    expect(row?.token).toBeTruthy();
  });

  it("returns 400 when email is missing", async () => {
    const app = buildApp();
    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
      role: "member",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: Array<{ path: string }> }>();
    expect(body.error).toBe("Validation failed");
    expect(body.details.some((d) => d.path === "email")).toBe(true);
  });

  it("returns 400 when email is invalid", async () => {
    const app = buildApp();
    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
      email: "not-an-email",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Validation failed");
  });

  it("replaces an expired invitation, and leaves other people's and other workspaces' alone", async () => {
    const day = 24 * 60 * 60 * 1000;
    const expired = { invitedBy: TEST_USER.id, expiresAt: new Date(Date.now() - day) };
    const elsewhere = await seedWorkspace(d1, TEST_USER.id, { name: "Elsewhere" });
    const email = "lapsed@example.com";
    const lapsed = await seedInvitation(d1, workspaceId, { ...expired, email });
    const kept = [
      await seedInvitation(d1, workspaceId, { ...expired, email: "other@example.com" }),
      await seedInvitation(d1, elsewhere, { ...expired, email }),
      await seedInvitation(d1, workspaceId, { ...expired, email, status: "accepted" }),
    ];

    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, { email });
    const res = await buildApp().request(req, undefined, env);

    expect(res.status).toBe(201);
    const { invitation } = await res.json<{ invitation: { id: string } }>();
    const { results } = await d1.prepare("SELECT id FROM invitation").all<{ id: string }>();
    const ids = results.map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining([invitation.id, ...kept]));
    expect(ids).not.toContain(lapsed);
  });

  it("returns 400 when a pending invitation already exists for the email", async () => {
    const app = buildApp();
    await seedInvitation(d1, workspaceId, {
      email: "duplicate@example.com",
      invitedBy: TEST_USER.id,
    });

    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
      email: "duplicate@example.com",
      role: "member",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("A pending invitation already exists for this email");
  });

  it("returns 400 when the user is already a workspace member", async () => {
    const app = buildApp();
    const tempWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Temp WS",
    });
    await seedWorkspaceMember(d1, tempWsId, TEST_USER_2.id, "member");

    const req = jsonRequest("POST", `/workspaces/${tempWsId}/invitations`, {
      email: TEST_USER_2.email,
      role: "member",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("User is already a member of this workspace");
  });

  it("creates invitation with default role when role is omitted", async () => {
    const app = buildApp();
    const req = jsonRequest("POST", `/workspaces/${workspaceId}/invitations`, {
      email: "norole@example.com",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(201);
    const body = await res.json<{ invitation: { role: string } }>();
    expect(body.invitation.role).toBe("member");
  });
});

describe("listInvitations", () => {
  let listWsId: string;

  beforeAll(async () => {
    listWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "List Invitations WS",
    });
    await seedInvitation(d1, listWsId, {
      email: "pending1@example.com",
      invitedBy: TEST_USER.id,
      status: "pending",
    });
    await seedInvitation(d1, listWsId, {
      email: "pending2@example.com",
      invitedBy: TEST_USER.id,
      status: "pending",
    });
    await seedInvitation(d1, listWsId, {
      email: "revoked@example.com",
      invitedBy: TEST_USER.id,
      status: "revoked",
    });
  });

  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-1", role: "owner" },
      })
    );
    app.get("/workspaces/:workspaceId/invitations", listInvitations);
    return app;
  }

  it("returns only pending invitations for the workspace", async () => {
    const app = buildApp();
    const res = await app.request(`/workspaces/${listWsId}/invitations`, undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{ invitations: Array<{ email: string; status: string }> }>();
    expect(body.invitations).toHaveLength(2);
    const emails = body.invitations.map((i) => i.email).sort();
    expect(emails).toEqual(["pending1@example.com", "pending2@example.com"]);
    for (const inv of body.invitations) {
      expect(inv.status).toBe("pending");
    }
  });

  it("returns empty array when no pending invitations exist", async () => {
    const emptyWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Empty WS",
    });
    const app = buildApp();
    const res = await app.request(`/workspaces/${emptyWsId}/invitations`, undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{ invitations: Array<unknown> }>();
    expect(body.invitations).toHaveLength(0);
  });
});

describe("revokeInvitation", () => {
  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-1", role: "owner" },
      })
    );
    app.delete("/workspaces/:workspaceId/invitations/:id", revokeInvitation);
    return app;
  }

  it("revokes a pending invitation", async () => {
    const revokeWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Revoke WS",
    });
    const invId = await seedInvitation(d1, revokeWsId, {
      email: "torevoke@example.com",
      invitedBy: TEST_USER.id,
    });
    const app = buildApp();
    const req = jsonRequest("DELETE", `/workspaces/${revokeWsId}/invitations/${invId}`);
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean }>();
    expect(body.ok).toBe(true);

    const row = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind(invId)
      .first<{ status: string }>();
    expect(row?.status).toBe("revoked");
  });

  it("returns 404 for a nonexistent invitation", async () => {
    const app = buildApp();
    const req = jsonRequest("DELETE", `/workspaces/${workspaceId}/invitations/nonexistent-id`);
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation not found");
  });
});

describe("listMyPendingInvitations", () => {
  let myPendingWsId: string;

  beforeAll(async () => {
    myPendingWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "My Pending WS",
    });
    await seedInvitation(d1, myPendingWsId, {
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      status: "pending",
    });
    await seedInvitation(d1, myPendingWsId, {
      email: "someone-else@example.com",
      invitedBy: TEST_USER.id,
      status: "pending",
    });
    const anotherWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Already Accepted WS",
    });
    await seedInvitation(d1, anotherWsId, {
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      status: "accepted",
    });
  });

  function buildApp(user: typeof TEST_USER | typeof TEST_USER_2) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.get("/invitations/pending", listMyPendingInvitations);
    return app;
  }

  it("returns pending invitations for the current user's email", async () => {
    const app = buildApp(TEST_USER_2);
    const res = await app.request("/invitations/pending", undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{
      invitations: Array<{
        workspace?: { id: string; name: string };
        invitedBy?: { id: string; name: string };
      }>;
    }>();
    const matchingInvs = body.invitations.filter((inv) => inv.workspace?.id === myPendingWsId);
    expect(matchingInvs.length).toBe(1);
    expect(matchingInvs[0].workspace?.name).toBe("My Pending WS");
    expect(matchingInvs[0].invitedBy?.id).toBe(TEST_USER.id);
    expect(matchingInvs[0].invitedBy?.name).toBe(TEST_USER.name);
  });

  it("returns empty array when user has no pending invitations", async () => {
    const app = buildApp(TEST_USER);
    const res = await app.request("/invitations/pending", undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{ invitations: Array<unknown> }>();
    expect(Array.isArray(body.invitations)).toBe(true);
  });
});

describe("getInvitation", () => {
  const knownToken = "known-token-for-get-test";
  let getInvWsId: string;

  beforeAll(async () => {
    getInvWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Get Invitation WS",
    });
    await seedInvitation(d1, getInvWsId, {
      email: "get-inv@example.com",
      invitedBy: TEST_USER.id,
      token: knownToken,
      status: "pending",
    });
  });

  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeEnv(d1));
    app.get("/invitations/:token", getInvitation);
    return app;
  }

  it("returns invitation details by token", async () => {
    const app = buildApp();
    const res = await app.request(`/invitations/${knownToken}`, undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{
      invitation: {
        email: string;
        workspace?: { id: string; name: string };
        invitedBy?: { id: string };
      };
    }>();
    expect(body.invitation).toBeDefined();
    expect(body.invitation.email).toBe("get-inv@example.com");
    expect(body.invitation.workspace?.id).toBe(getInvWsId);
    expect(body.invitation.workspace?.name).toBe("Get Invitation WS");
    expect(body.invitation.invitedBy?.id).toBe(TEST_USER.id);
  });

  it("returns 404 for an invalid token", async () => {
    const app = buildApp();
    const res = await app.request("/invitations/nonexistent-token", undefined, env);

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation not found");
  });

  it("returns 400 for an already accepted invitation", async () => {
    const acceptedWs = await seedWorkspace(d1, TEST_USER.id, {
      name: "Accepted WS",
    });
    const acceptedToken = "accepted-token-test";
    await seedInvitation(d1, acceptedWs, {
      email: "accepted@example.com",
      invitedBy: TEST_USER.id,
      token: acceptedToken,
      status: "accepted",
    });
    const app = buildApp();
    const res = await app.request(`/invitations/${acceptedToken}`, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation is accepted");
  });

  it("returns 400 for a revoked invitation", async () => {
    const revokedWs = await seedWorkspace(d1, TEST_USER.id, {
      name: "Revoked Invite WS",
    });
    const revokedToken = "revoked-token-test";
    await seedInvitation(d1, revokedWs, {
      email: "revoked-get@example.com",
      invitedBy: TEST_USER.id,
      token: revokedToken,
      status: "revoked",
    });
    const app = buildApp();
    const res = await app.request(`/invitations/${revokedToken}`, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation is revoked");
  });
});

describe("acceptInvitation", () => {
  function buildApp(user: typeof TEST_USER | typeof TEST_USER_2) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);
    return app;
  }

  it("accepts an invitation and creates a workspace membership", async () => {
    const acceptWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Accept WS",
    });
    const acceptToken = "accept-test-token";
    await seedInvitation(d1, acceptWsId, {
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: acceptToken,
      role: "member",
      status: "pending",
    });

    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {
      token: acceptToken,
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean; workspaceId: string }>();
    expect(body.ok).toBe(true);
    expect(body.workspaceId).toBe(acceptWsId);

    const membership = await d1
      .prepare("SELECT userId, role FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(acceptWsId, TEST_USER_2.id)
      .first<{ userId: string; role: string }>();
    expect(membership).toBeDefined();
    expect(membership?.userId).toBe(TEST_USER_2.id);
    expect(membership?.role).toBe("member");

    const joined = await d1
      .prepare("SELECT joinedAt FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(acceptWsId, TEST_USER_2.id)
      .first<{ joinedAt: number }>();
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(joined!.joinedAt).toBeGreaterThan(nowSeconds - 300);
    expect(joined!.joinedAt).toBeLessThanOrEqual(nowSeconds + 5);

    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE token = ?")
      .bind(acceptToken)
      .first<{ status: string }>();
    expect(inv?.status).toBe("accepted");
  });

  it("cannot accept an already accepted invitation", async () => {
    const alreadyAcceptedWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Already Accepted WS 2",
    });
    const alreadyAcceptedToken = "already-accepted-token";
    await seedInvitation(d1, alreadyAcceptedWsId, {
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: alreadyAcceptedToken,
      status: "accepted",
    });

    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {
      token: alreadyAcceptedToken,
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(409);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation is accepted");
  });

  it("returns 404 for a nonexistent token", async () => {
    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {
      token: "nonexistent-token",
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(404);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Invitation not found");
  });

  it("returns 403 when email does not match the invitation", async () => {
    const mismatchWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Mismatch WS",
    });
    const mismatchToken = "mismatch-email-token";
    await seedInvitation(d1, mismatchWsId, {
      email: "other-user@example.com",
      invitedBy: TEST_USER.id,
      token: mismatchToken,
      status: "pending",
    });

    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {
      token: mismatchToken,
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("This invitation was sent to a different email address");
  });

  it("returns 400 when user is already a workspace member", async () => {
    const alreadyMemberWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Already Member WS",
    });
    await seedWorkspaceMember(d1, alreadyMemberWsId, TEST_USER_2.id, "member");
    const alreadyMemberToken = "already-member-token";
    await seedInvitation(d1, alreadyMemberWsId, {
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: alreadyMemberToken,
      status: "pending",
    });

    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {
      token: alreadyMemberToken,
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("You are already a member of this workspace");
  });

  it("returns 400 when neither selector is supplied", async () => {
    const app = buildApp(TEST_USER_2);
    const req = jsonRequest("POST", "/invitations/accept", {});
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(400);
    const body = await res.json<{ error: string; details: Array<{ message: string }> }>();
    expect(body.error).toBe("Validation failed");
    expect(
      body.details.some((d) => d.message.includes("Provide exactly one of token or invitationId"))
    ).toBe(true);
  });
});

describe("createInvitation — email delivery", () => {
  let deliveryWsId: string;

  beforeAll(async () => {
    deliveryWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Delivery WS",
    });
  });

  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-1", role: "owner" } }));
    app.post(
      "/workspaces/:workspaceId/invitations",
      validateBody(createInvitationSchema),
      createInvitation
    );
    return app;
  }

  it("emails a brand-new address a link that resolves the invitation", async () => {
    const app = buildApp();
    const email = "brand-new-invitee@example.com";
    const req = jsonRequest("POST", `/workspaces/${deliveryWsId}/invitations`, {
      email,
      role: "admin",
    });
    const res = await app.request(req, undefined, env);
    expect(res.status).toBe(201);

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));

    const sent = mockEmailSend.mock.calls[0][0];
    expect(sent.to).toBe(email);
    expect(sent.from).toBe("noreply@cadence.example.com");
    expect(sent.subject).toContain("Delivery WS");

    const row = await d1
      .prepare("SELECT token FROM invitation WHERE workspaceId = ? AND email = ?")
      .bind(deliveryWsId, email)
      .first<{ token: string }>();
    const expectedUrl = `https://cadence.example.com/invite/${row!.token}`;
    expect(sent.html).toContain(expectedUrl);
    expect(sent.text).toContain(expectedUrl);
    expect(sent.html).toContain("admin");
  });

  it("emails invitees who already have an account too", async () => {
    const app = buildApp();
    const req = jsonRequest("POST", `/workspaces/${deliveryWsId}/invitations`, {
      email: TEST_USER_2.email,
    });
    const res = await app.request(req, undefined, env);
    expect(res.status).toBe(201);

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));
    expect(mockEmailSend.mock.calls[0][0].to).toBe(TEST_USER_2.email);

    await vi.waitFor(async () => {
      const notification = await d1
        .prepare("SELECT type FROM notification WHERE userId = ? AND type = 'invitation_received'")
        .bind(TEST_USER_2.id)
        .first<{ type: string }>();
      expect(notification?.type).toBe("invitation_received");
    });
  });

  it("still returns 201 when the mail provider fails", async () => {
    mockEmailSend.mockImplementation(() => Promise.reject(new Error("smtp down")));

    const app = buildApp();
    const email = "provider-down@example.com";
    const req = jsonRequest("POST", `/workspaces/${deliveryWsId}/invitations`, {
      email,
    });
    const res = await app.request(req, undefined, env);

    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));

    const row = await d1
      .prepare("SELECT status FROM invitation WHERE workspaceId = ? AND email = ?")
      .bind(deliveryWsId, email)
      .first<{ status: string }>();
    expect(row?.status).toBe("pending");
  });
});

describe("invitation tokens are not disclosed by list endpoints", () => {
  let secretWsId: string;
  const secretToken = "confidentiality-probe-token";

  beforeAll(async () => {
    secretWsId = await seedWorkspace(d1, TEST_USER.id, {
      name: "Confidentiality WS",
    });
    await seedInvitation(d1, secretWsId, {
      id: "confidentiality-inv-id",
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: secretToken,
      status: "pending",
    });
  });

  it("listInvitations returns no token field and never leaks the value", async () => {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-1", role: "owner" } }));
    app.get("/workspaces/:workspaceId/invitations", listInvitations);

    const res = await app.request(`/workspaces/${secretWsId}/invitations`, undefined, env);
    expect(res.status).toBe(200);

    const raw = await res.text();
    expect(raw).not.toContain(secretToken);

    const body = JSON.parse(raw) as { invitations: Record<string, unknown>[] };
    expect(body.invitations.length).toBeGreaterThan(0);
    for (const inv of body.invitations) {
      expect(inv).not.toHaveProperty("token");
    }
    expect(body.invitations[0].email).toBeTruthy();
    expect(body.invitations[0].role).toBeTruthy();
    expect(body.invitations[0].createdAt).toBeTruthy();
  });

  it("listMyPendingInvitations returns no token field and never leaks the value", async () => {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER_2));
    app.get("/invitations/pending", listMyPendingInvitations);

    const res = await app.request("/invitations/pending", undefined, env);
    expect(res.status).toBe(200);

    const raw = await res.text();
    expect(raw).not.toContain(secretToken);

    const body = JSON.parse(raw) as { invitations: Record<string, unknown>[] };
    const probe = body.invitations.find((i) => i.id === "confidentiality-inv-id");
    expect(probe).toBeDefined();
    expect(probe).not.toHaveProperty("token");
    expect(probe!.id).toBe("confidentiality-inv-id");
  });
});

describe("getInvitationLink", () => {
  let linkWsId: string;

  beforeAll(async () => {
    linkWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Link WS" });
  });

  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use(
      "/*",
      fakeAuth(d1, TEST_USER, {
        workspaceMembership: { id: "wm-1", role: "owner" },
      })
    );
    app.get("/workspaces/:workspaceId/invitations/:id/link", getInvitationLink);
    return app;
  }

  it("returns the invite URL for a pending invitation", async () => {
    await seedInvitation(d1, linkWsId, {
      id: "link-pending-inv",
      email: "link-pending@example.com",
      invitedBy: TEST_USER.id,
      token: "link-pending-token",
      status: "pending",
    });

    const res = await buildApp().request(
      `/workspaces/${linkWsId}/invitations/link-pending-inv/link`,
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ url: string }>();
    expect(body.url).toBe("https://cadence.example.com/invite/link-pending-token");
  });

  it("returns 404 for an invitation belonging to another workspace", async () => {
    const otherWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Other Link WS" });
    await seedInvitation(d1, otherWsId, {
      id: "link-foreign-inv",
      email: "link-foreign@example.com",
      invitedBy: TEST_USER.id,
      token: "link-foreign-token",
      status: "pending",
    });

    const res = await buildApp().request(
      `/workspaces/${linkWsId}/invitations/link-foreign-inv/link`,
      undefined,
      env
    );

    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("link-foreign-token");
  });

  it("refuses to hand out a link for a revoked invitation", async () => {
    await seedInvitation(d1, linkWsId, {
      id: "link-revoked-inv",
      email: "link-revoked@example.com",
      invitedBy: TEST_USER.id,
      token: "link-revoked-token",
      status: "revoked",
    });

    const res = await buildApp().request(
      `/workspaces/${linkWsId}/invitations/link-revoked-inv/link`,
      undefined,
      env
    );

    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("link-revoked-token");
  });

  it("refuses to hand out a link for an expired invitation", async () => {
    await seedInvitation(d1, linkWsId, {
      id: "link-expired-inv",
      email: "link-expired@example.com",
      invitedBy: TEST_USER.id,
      token: "link-expired-token",
      status: "pending",
      expiresAt: new Date(Date.now() - 60_000),
    });

    const res = await buildApp().request(
      `/workspaces/${linkWsId}/invitations/link-expired-inv/link`,
      undefined,
      env
    );

    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("link-expired-token");
  });
});

const ATTACKER_USER = {
  ...TEST_USER_2,
  id: "attacker-user-id",
  name: "Attacker",
  email: "attacker@example.com",
};

describe("acceptInvitation by invitationId", () => {
  beforeAll(async () => {
    await seedUser(d1, ATTACKER_USER);
  });

  function buildApp(user: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);
    return app;
  }

  async function seedPendingInvite(opts: {
    id: string;
    wsName: string;
    email?: string;
    status?: string;
    expiresAt?: Date;
  }) {
    const wsId = await seedWorkspace(d1, TEST_USER.id, { name: opts.wsName });
    await seedInvitation(d1, wsId, {
      id: opts.id,
      email: opts.email ?? TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: `${opts.id}-token`,
      role: "member",
      status: opts.status ?? "pending",
      ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
    });
    return wsId;
  }

  it("lets the invited user accept with only the id", async () => {
    const wsId = await seedPendingInvite({ id: "byid-happy", wsName: "ById Happy WS" });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-happy" }),
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean; workspaceId: string }>();
    expect(body.ok).toBe(true);
    expect(body.workspaceId).toBe(wsId);

    const membership = await d1
      .prepare("SELECT role FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ role: string }>();
    expect(membership?.role).toBe("member");

    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("byid-happy")
      .first<{ status: string }>();
    expect(inv?.status).toBe("accepted");
  });

  it("refuses a different signed-in user holding someone else's invitation id", async () => {
    const wsId = await seedPendingInvite({ id: "byid-hijack", wsName: "ById Hijack WS" });

    const res = await buildApp(ATTACKER_USER).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-hijack" }),
      undefined,
      env
    );

    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("This invitation was sent to a different email address");

    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, ATTACKER_USER.id)
      .first<{ id: string }>();
    expect(membership).toBeNull();

    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("byid-hijack")
      .first<{ status: string }>();
    expect(inv?.status).toBe("pending");
  });

  it("refuses the workspace owner accepting an invitation they issued", async () => {
    await seedPendingInvite({ id: "byid-owner", wsName: "ById Owner WS" });

    const res = await buildApp(TEST_USER).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-owner" }),
      undefined,
      env
    );

    expect(res.status).toBe(403);
    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("byid-owner")
      .first<{ status: string }>();
    expect(inv?.status).toBe("pending");
  });

  it("returns 404 for an unknown id", async () => {
    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "no-such-invitation" }),
      undefined,
      env
    );
    expect(res.status).toBe(404);
  });

  it("returns 409 for a revoked invitation", async () => {
    const wsId = await seedPendingInvite({
      id: "byid-revoked",
      wsName: "ById Revoked WS",
      status: "revoked",
    });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-revoked" }),
      undefined,
      env
    );

    expect(res.status).toBe(409);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ id: string }>();
    expect(membership).toBeNull();
  });

  it("returns 409 for an already-accepted invitation", async () => {
    await seedPendingInvite({
      id: "byid-accepted",
      wsName: "ById Accepted WS",
      status: "accepted",
    });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-accepted" }),
      undefined,
      env
    );
    expect(res.status).toBe(409);
  });

  it("returns 400 for an expired invitation", async () => {
    const wsId = await seedPendingInvite({
      id: "byid-expired",
      wsName: "ById Expired WS",
      expiresAt: new Date(Date.now() - 60_000),
    });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-expired" }),
      undefined,
      env
    );

    expect(res.status).toBe(400);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ id: string }>();
    expect(membership).toBeNull();
  });

  it("rejects a body carrying both selectors", async () => {
    await seedPendingInvite({ id: "byid-both", wsName: "ById Both WS" });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", {
        invitationId: "byid-both",
        token: "byid-both-token",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(400);
    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("byid-both")
      .first<{ status: string }>();
    expect(inv?.status).toBe("pending");
  });

  it("still accepts via the emailed token path", async () => {
    const wsId = await seedPendingInvite({ id: "byid-token-path", wsName: "ById Token Path WS" });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { token: "byid-token-path-token" }),
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ id: string }>();
    expect(membership).not.toBeNull();
  });

  it("matches the invited address case-insensitively", async () => {
    const wsId = await seedPendingInvite({
      id: "byid-case",
      wsName: "ById Case WS",
      email: TEST_USER_2.email.toUpperCase(),
    });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { invitationId: "byid-case" }),
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ id: string }>();
    expect(membership).not.toBeNull();
  });
});

describe("createInvitation — invited email is normalised", () => {
  const CASE_USER: TestUserFixture = {
    id: "case-user-id",
    name: "Casey Case",
    email: "casey@example.com",
    emailVerified: true,
    image: null,
    createdAt: new Date("2025-01-01"),
    updatedAt: new Date("2025-01-01"),
  };

  let normWsId: string;

  beforeAll(async () => {
    await seedUser(d1, CASE_USER);
    normWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Normalisation WS" });
  });

  function buildApp(user: TestUserFixture = TEST_USER) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user, { workspaceMembership: { id: "wm-1", role: "owner" } }));
    app.post(
      "/workspaces/:workspaceId/invitations",
      validateBody(createInvitationSchema),
      createInvitation
    );
    app.get("/invitations/pending", listMyPendingInvitations);
    return app;
  }

  it("stores a mixed-case, whitespace-padded address folded and trimmed", async () => {
    const res = await buildApp().request(
      jsonRequest("POST", `/workspaces/${normWsId}/invitations`, {
        email: "  Mixed.Case@Example.COM  ",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(201);
    const body = await res.json<{ invitation: { email: string; id: string } }>();
    expect(body.invitation.email).toBe("mixed.case@example.com");

    const row = await d1
      .prepare("SELECT email FROM invitation WHERE id = ?")
      .bind(body.invitation.id)
      .first<{ email: string }>();
    expect(row?.email).toBe("mixed.case@example.com");

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));
    expect(mockEmailSend.mock.calls[0][0].to).toBe("mixed.case@example.com");
  });

  it("notifies and emails an existing account whose address differs only in case", async () => {
    const res = await buildApp().request(
      jsonRequest("POST", `/workspaces/${normWsId}/invitations`, {
        email: "Casey@Example.com",
      }),
      undefined,
      env
    );
    expect(res.status).toBe(201);

    await vi.waitFor(() =>
      expect(mockEmailSend.mock.calls.map((call) => call[0].to)).toContain("casey@example.com")
    );

    await vi.waitFor(async () => {
      const notification = await d1
        .prepare(
          "SELECT type, workspaceId FROM notification WHERE userId = ? AND type = 'invitation_received'"
        )
        .bind(CASE_USER.id)
        .first<{ type: string; workspaceId: string }>();
      expect(notification?.workspaceId).toBe(normWsId);
    });
  });

  it("surfaces the invitation in the invitee's own pending list", async () => {
    const res = await buildApp(CASE_USER).request(
      new Request("http://localhost/invitations/pending"),
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const body = await res.json<{
      invitations: Array<{ workspace: { id: string } | null }>;
    }>();
    expect(body.invitations.some((inv) => inv.workspace?.id === normWsId)).toBe(true);
  });

  it("treats a case-variant duplicate as a duplicate", async () => {
    const res = await buildApp().request(
      jsonRequest("POST", `/workspaces/${normWsId}/invitations`, {
        email: "CASEY@EXAMPLE.COM",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(400);
    expect((await res.json<{ error: string }>()).error).toBe(
      "A pending invitation already exists for this email"
    );

    const count = await d1
      .prepare(
        "SELECT COUNT(*) AS n FROM invitation WHERE workspaceId = ? AND email = 'casey@example.com' AND status = 'pending'"
      )
      .bind(normWsId)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);

    expect(mockEmailSend.mock.calls.map((call) => call[0].to)).not.toContain("casey@example.com");
  });

  it("matches a folded invitation against a session whose address is not folded", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, { name: "Fold Accept WS" });
    await seedInvitation(d1, wsId, {
      id: "fold-accept-inv",
      email: "folded-invitee@example.com",
      invitedBy: TEST_USER.id,
      token: "fold-accept-token",
      status: "pending",
    });

    const shoutingUser: TestUserFixture = {
      ...CASE_USER,
      id: "shouting-user-id",
      email: "FOLDED-INVITEE@Example.com",
    };
    await seedUser(d1, { ...shoutingUser, email: "folded-invitee@example.com" });

    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, shoutingUser));
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);

    const res = await app.request(
      jsonRequest("POST", "/invitations/accept", { token: "fold-accept-token" }),
      undefined,
      env
    );

    expect(res.status).toBe(200);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, shoutingUser.id)
      .first<{ id: string }>();
    expect(membership).not.toBeNull();
  });
});

describe("createInvitation — sender address", () => {
  let fromWsId: string;

  beforeAll(async () => {
    fromWsId = await seedWorkspace(d1, TEST_USER.id, { name: "From WS" });
  });

  function buildApp() {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER, { workspaceMembership: { id: "wm-1", role: "owner" } }));
    app.post(
      "/workspaces/:workspaceId/invitations",
      validateBody(createInvitationSchema),
      createInvitation
    );
    return app;
  }

  it("falls back to the shared default when EMAIL_FROM is unset", async () => {
    const envWithoutFrom = { BETTER_AUTH_URL: "https://cadence.example.com" } as AppBindings;

    const res = await buildApp().request(
      jsonRequest("POST", `/workspaces/${fromWsId}/invitations`, {
        email: "no-from-configured@example.com",
      }),
      undefined,
      envWithoutFrom
    );
    expect(res.status).toBe(201);

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));
    expect(mockEmailSend.mock.calls[0][0].from).toBe("noreply@example.com");
  });

  it("prefers a configured EMAIL_FROM over the fallback", async () => {
    const res = await buildApp().request(
      jsonRequest("POST", `/workspaces/${fromWsId}/invitations`, {
        email: "from-configured@example.com",
      }),
      undefined,
      env
    );
    expect(res.status).toBe(201);

    await vi.waitFor(() => expect(mockEmailSend).toHaveBeenCalledTimes(1));
    expect(mockEmailSend.mock.calls[0][0].from).toBe("noreply@cadence.example.com");
  });
});

describe("createInvitation — granting the admin role", () => {
  let rankWsId: string;

  beforeAll(async () => {
    rankWsId = await seedWorkspace(d1, TEST_USER_2.id, { name: "Rank WS" });
    await seedWorkspaceMember(d1, rankWsId, TEST_USER.id, "admin");
  });

  function buildApp(user: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user, { workspaceMembership: { id: "wm-1", role: "owner" } }));
    app.post(
      "/workspaces/:workspaceId/invitations",
      validateBody(createInvitationSchema),
      createInvitation
    );
    return app;
  }

  it("refuses an admin who tries to invite a peer admin, writing nothing", async () => {
    const res = await buildApp(TEST_USER).request(
      jsonRequest("POST", `/workspaces/${rankWsId}/invitations`, {
        email: "peer-admin@example.com",
        role: "admin",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe(
      "Only the workspace owner can invite someone as an admin"
    );

    const row = await d1
      .prepare("SELECT id FROM invitation WHERE workspaceId = ? AND email = ?")
      .bind(rankWsId, "peer-admin@example.com")
      .first<{ id: string }>();
    expect(row).toBeNull();
    expect(mockEmailSend).not.toHaveBeenCalled();
  });

  it("still lets that admin invite a plain member", async () => {
    const res = await buildApp(TEST_USER).request(
      jsonRequest("POST", `/workspaces/${rankWsId}/invitations`, {
        email: "plain-member@example.com",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(201);
    const row = await d1
      .prepare("SELECT role FROM invitation WHERE workspaceId = ? AND email = ?")
      .bind(rankWsId, "plain-member@example.com")
      .first<{ role: string }>();
    expect(row?.role).toBe("member");
  });

  it("lets the workspace owner invite an admin", async () => {
    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", `/workspaces/${rankWsId}/invitations`, {
        email: "owner-minted-admin@example.com",
        role: "admin",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(201);
    const row = await d1
      .prepare("SELECT role, status FROM invitation WHERE workspaceId = ? AND email = ?")
      .bind(rankWsId, "owner-minted-admin@example.com")
      .first<{ role: string; status: string }>();
    expect(row?.role).toBe("admin");
    expect(row?.status).toBe("pending");
  });

  it("refuses the admin role before answering whether the invitee already exists", async () => {
    const res = await buildApp(TEST_USER).request(
      jsonRequest("POST", `/workspaces/${rankWsId}/invitations`, {
        email: TEST_USER_2.email,
        role: "admin",
      }),
      undefined,
      env
    );

    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe(
      "Only the workspace owner can invite someone as an admin"
    );
  });
});

describe("acceptInvitation — concurrency", () => {
  function buildApp(user: TestUserFixture) {
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, user));
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);
    return app;
  }

  it("gives one caller 200 and every other caller a clean 409, never a 500", async () => {
    const raceWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Race WS" });
    await seedInvitation(d1, raceWsId, {
      id: "race-inv",
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: "race-token",
      status: "pending",
    });

    const app = buildApp(TEST_USER_2);
    const responses = await Promise.all(
      Array.from({ length: 5 }, async () =>
        app.request(
          jsonRequest("POST", "/invitations/accept", { token: "race-token" }),
          undefined,
          env
        )
      )
    );
    const statuses = responses.map((r) => r.status);

    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);

    const count = await d1
      .prepare("SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(raceWsId, TEST_USER_2.id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);

    const inv = await d1
      .prepare("SELECT status, acceptedAt FROM invitation WHERE id = ?")
      .bind("race-inv")
      .first<{ status: string; acceptedAt: number | null }>();
    expect(inv?.status).toBe("accepted");
    expect(inv?.acceptedAt).not.toBeNull();
  });

  it("leaves a revoked invitation revoked and grants nothing", async () => {
    const revokedWsId = await seedWorkspace(d1, TEST_USER.id, { name: "Revoked Race WS" });
    await seedInvitation(d1, revokedWsId, {
      id: "revoked-race-inv",
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: "revoked-race-token",
      status: "revoked",
    });

    const res = await buildApp(TEST_USER_2).request(
      jsonRequest("POST", "/invitations/accept", { token: "revoked-race-token" }),
      undefined,
      env
    );

    expect(res.status).toBe(409);
    const membership = await d1
      .prepare("SELECT id FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(revokedWsId, TEST_USER_2.id)
      .first<{ id: string }>();
    expect(membership).toBeNull();

    const inv = await d1
      .prepare("SELECT status FROM invitation WHERE id = ?")
      .bind("revoked-race-inv")
      .first<{ status: string }>();
    expect(inv?.status).toBe("revoked");
  });

  it("changes nothing, not even the workspace's updatedAt, when revoked mid-accept", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, { name: "Revoked Mid-Accept WS" });
    await d1.prepare("UPDATE workspace SET updatedAt = 1750000000 WHERE id = ?").bind(wsId).run();
    const invitationId = await seedInvitation(d1, wsId, { email: TEST_USER_2.email });

    const db = createDb(d1);
    const runBatch = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementation(async (statements) => {
      await d1
        .prepare("UPDATE invitation SET status = 'revoked' WHERE id = ?")
        .bind(invitationId)
        .run();
      return await runBatch(statements);
    });
    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER_2));
    app.use("/*", async (c, next) => {
      c.set("db", db);
      await next();
    });
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);

    const res = await app.request(
      jsonRequest("POST", "/invitations/accept", { invitationId }),
      undefined,
      env
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "Invitation is revoked" });
    const stored = await d1
      .prepare(
        `SELECT updatedAt, (SELECT COUNT(*) FROM workspace_member WHERE workspaceId = workspace.id) AS members
         FROM workspace WHERE id = ?`
      )
      .bind(wsId)
      .first<{ updatedAt: number; members: number }>();
    expect(stored).toEqual({ updatedAt: 1_750_000_000, members: 1 });
  });
});

describe("acceptInvitation — two invitations, one workspace, accepted at once", () => {
  it("grants one membership and answers the loser 400, never 500", async () => {
    const wsId = await seedWorkspace(d1, TEST_USER.id, { name: "Double Invite WS" });
    await seedInvitation(d1, wsId, {
      id: "double-inv-a",
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: "double-inv-a-token",
      status: "pending",
    });
    await seedInvitation(d1, wsId, {
      id: "double-inv-b",
      email: TEST_USER_2.email,
      invitedBy: TEST_USER.id,
      token: "double-inv-b-token",
      status: "pending",
    });

    const app = new Hono<AppEnv>();
    app.use("/*", fakeAuth(d1, TEST_USER_2));
    app.post("/invitations/accept", validateBody(acceptInvitationSchema), acceptInvitation);

    const responses = await Promise.all(
      ["double-inv-a-token", "double-inv-b-token"].map(async (token) =>
        app.request(jsonRequest("POST", "/invitations/accept", { token }), undefined, env)
      )
    );
    const statuses = responses.map((r) => r.status);

    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 400)).toHaveLength(1);

    const count = await d1
      .prepare("SELECT COUNT(*) AS n FROM workspace_member WHERE workspaceId = ? AND userId = ?")
      .bind(wsId, TEST_USER_2.id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);

    const rows = await d1
      .prepare("SELECT id, status, acceptedAt FROM invitation WHERE id IN (?, ?) ORDER BY id")
      .bind("double-inv-a", "double-inv-b")
      .all<{ id: string; status: string; acceptedAt: number | null }>();
    const byStatus = rows.results.map((r) => r.status).sort();
    expect(byStatus).toEqual(["accepted", "pending"]);

    const released = rows.results.find((r) => r.status === "pending");
    expect(released?.acceptedAt).toBeNull();
  });
});
