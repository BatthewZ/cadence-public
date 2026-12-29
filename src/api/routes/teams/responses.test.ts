/// <reference types="@cloudflare/workers-types" />
import { afterAll, beforeAll, describe, expect } from "vitest";

import {
  createTestD1,
  documentedApi,
  fakeAuth,
  itRepliesAsDeclared,
  makeTestUser,
  seedTeam,
  seedTeamMember,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../../test-utils";
import teamRoutes from "./teams.routes";

const OWNER = makeTestUser("owner", "Owner");
const MEMBER = makeTestUser("member", "Member");
const TEAMS = "/workspaces/{workspaceId}/teams";
const TEAM = `${TEAMS}/{teamId}`;

const send = {} as Record<"owner", ReturnType<typeof documentedApi>>;
let d1: D1Database;
let dispose: () => Promise<void>;
let here: { workspaceId: string; teamId: string; userId: string };

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  for (const user of [OWNER, MEMBER]) await seedUser(d1, user);
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, MEMBER.id);
  const teamId = await seedTeam(d1, workspaceId, { name: "Kites" });
  await seedTeamMember(d1, teamId, MEMBER.id, "lead");
  here = { workspaceId, teamId, userId: MEMBER.id };
  send.owner = documentedApi(teamRoutes, fakeAuth(d1, OWNER));
});

afterAll(async () => {
  await dispose();
});

const newTeam = async () => ({ teamId: await seedTeam(d1, here.workspaceId) });

describe("team replies are as declared", () => {
  itRepliesAsDeclared({
    routes: teamRoutes,
    send,
    here: () => here,
    cases: [
      [
        `GET ${TEAMS} 200`,
        "with member counts",
        () => ({}),
        { teams: [{ name: "Kites", description: null, memberCount: 1 }] },
      ],
      [
        `POST ${TEAMS} 201`,
        "with a description",
        () => ({ body: { name: "Boats", description: "On the lake" } }),
        { team: { name: "Boats", description: "On the lake" } },
      ],
      [
        `GET ${TEAM} 200`,
        "with its members",
        () => ({}),
        { name: "Kites", members: [{ role: "lead", user: { name: "Member", image: null } }] },
      ],
      [
        `PATCH ${TEAM} 200`,
        "removing the description",
        async () => ({ params: await newTeam(), body: { description: null } }),
        { team: { name: "Test Team", description: null } },
      ],
      [
        `PATCH ${TEAM} 400`,
        "for an empty name",
        () => ({ body: { name: "" } }),
        { error: "Validation failed", details: [{ path: "name" }] },
      ],
      [
        `DELETE ${TEAM} 200`,
        "for the owner",
        async () => ({ params: await newTeam() }),
        { ok: true },
      ],
      [
        `POST ${TEAM}/members 201`,
        "without a role",
        async () => ({ params: await newTeam(), body: { userId: MEMBER.id } }),
        {
          member: { userId: MEMBER.id, role: "member", joinedAt: expect.any(String) as string },
        },
      ],
      [`DELETE ${TEAM}/members/{userId} 200`, "for someone in it", () => ({}), { ok: true }],
    ],
  });
});
