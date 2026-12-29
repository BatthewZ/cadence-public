/// <reference types="@cloudflare/workers-types" />

import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProjectSchema, duplicateProjectSchema } from "../../../shared/schemas/project";
import { updateWorkspaceSchema } from "../../../shared/schemas/workspace";
import type { AppEnv } from "../../env";
import {
  requireAccess,
  requireProjectCreation,
  requireWorkspaceMember,
  requireWorkspaceRole,
} from "../../middleware/authorize";
import { validateBody } from "../../middleware/validate";
import {
  createTestD1,
  fakeAuth,
  fakeEnv,
  jsonRequest,
  makeTestUser,
  seedProject,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_USER,
  type TestUserFixture,
} from "../../test-utils";
import { createProject, duplicateProject } from "../projects/projects.handlers";
import { getWorkspace, updateWorkspace } from "./workspaces.handlers";

let d1: D1Database;
let dispose: () => Promise<void>;

const OWNER = TEST_USER;
const ADMIN = makeTestUser("policy-admin", "Policy Admin");
const MEMBER = makeTestUser("policy-member", "Policy Member");

beforeAll(async () => {
  const created = await createTestD1();
  d1 = created.d1;
  dispose = created.dispose;

  await seedUser(d1, OWNER);
  await seedUser(d1, ADMIN);
  await seedUser(d1, MEMBER);
});

afterAll(async () => {
  await dispose();
});

async function seedPolicyWorkspace(): Promise<string> {
  const workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, ADMIN.id, "admin");
  await seedWorkspaceMember(d1, workspaceId, MEMBER.id, "member");
  return workspaceId;
}

async function setStoredPolicy(workspaceId: string, policy: unknown): Promise<void> {
  await d1
    .prepare("UPDATE workspace SET policy = ? WHERE id = ?")
    .bind(policy === null ? null : JSON.stringify(policy), workspaceId)
    .run();
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function getStoredPolicy(workspaceId: string): Promise<string | null> {
  const row = await d1
    .prepare("SELECT policy FROM workspace WHERE id = ?")
    .bind(workspaceId)
    .first<{ policy: string | null }>();
  return row?.policy ?? null;
}

function createProjectApp(user: TestUserFixture) {
  const app = new Hono<AppEnv>();
  app.post(
    "/workspaces/:workspaceId/projects",
    fakeEnv(d1),
    fakeAuth(d1, user),
    requireWorkspaceMember(),
    requireProjectCreation(),
    validateBody(createProjectSchema),
    createProject
  );
  return app;
}

function duplicateProjectApp(user: TestUserFixture) {
  const app = new Hono<AppEnv>();
  app.post(
    "/projects/:projectId/duplicate",
    fakeEnv(d1),
    fakeAuth(d1, user),
    requireAccess("project", "admin"),
    requireProjectCreation(),
    validateBody(duplicateProjectSchema),
    duplicateProject
  );
  return app;
}

function workspaceApp(user: TestUserFixture) {
  const app = new Hono<AppEnv>();
  app.patch(
    "/workspaces/:workspaceId",
    fakeEnv(d1),
    fakeAuth(d1, user),
    requireWorkspaceRole("owner", "admin"),
    validateBody(updateWorkspaceSchema),
    updateWorkspace
  );
  app.get(
    "/workspaces/:workspaceId",
    fakeEnv(d1),
    fakeAuth(d1, user),
    requireWorkspaceMember(),
    getWorkspace
  );
  return app;
}

describe("POST /workspaces/:workspaceId/projects — creation policy", () => {
  let workspaceId: string;

  beforeEach(async () => {
    workspaceId = await seedPolicyWorkspace();
  });

  it("lets a member create when the policy column was never written", async () => {
    expect(await getStoredPolicy(workspaceId)).toBeNull();

    const res = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Member Project" })
    );

    expect(res.status).toBe(201);
  });

  it("lets a member create when the policy explicitly allows it", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: true });

    const res = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Allowed" })
    );

    expect(res.status).toBe(201);
  });

  it("writes no project row when it refuses", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Refused" })
    );

    const count = await d1
      .prepare("SELECT COUNT(*) as c FROM project WHERE workspaceId = ?")
      .bind(workspaceId)
      .first<{ c: number }>();
    expect(count?.c).toBe(0);
  });

  it.each([
    ["owner", () => OWNER],
    ["admin", () => ADMIN],
  ])("still lets the %s create while the policy is off", async (_role, getUser) => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    const res = await createProjectApp(getUser()).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Admin Project" })
    );

    expect(res.status).toBe(201);
  });

  it("falls back to permissive when the stored policy is corrupt", async () => {
    await d1
      .prepare("UPDATE workspace SET policy = ? WHERE id = ?")
      .bind("{not json", workspaceId)
      .run();

    const res = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Corrupt Policy" })
    );

    expect(res.status).toBe(201);
  });

  it("applies each workspace's own policy, not a neighbour's", async () => {
    const otherWorkspaceId = await seedPolicyWorkspace();
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });
    await setStoredPolicy(otherWorkspaceId, { allowMemberProjectCreation: true });

    const refused = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "A" })
    );
    const allowed = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${otherWorkspaceId}/projects`, { name: "B" })
    );

    expect(refused.status).toBe(403);
    expect(allowed.status).toBe(201);
  });
});

describe("POST /projects/:projectId/duplicate — the second creation path", () => {
  let workspaceId: string;
  let memberOwnedProjectId: string;

  beforeEach(async () => {
    workspaceId = await seedPolicyWorkspace();

    const created = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "Seeded By Member" })
    );
    expect(created.status).toBe(201);
    const body = await readJson<{ project: { id: string } }>(created);
    memberOwnedProjectId = body.project.id;
  });

  it("lets the member duplicate their project while the policy is on", async () => {
    const res = await duplicateProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/projects/${memberOwnedProjectId}/duplicate`, { name: "Copy" })
    );

    expect(res.status).toBe(201);
  });

  it("refuses the duplicate once the policy is turned off, despite project-admin", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    const res = await duplicateProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/projects/${memberOwnedProjectId}/duplicate`, { name: "Copy" })
    );

    expect(res.status).toBe(403);
  });

  it("creates no copy when it refuses", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    await duplicateProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/projects/${memberOwnedProjectId}/duplicate`, { name: "Copy" })
    );

    const count = await d1
      .prepare("SELECT COUNT(*) as c FROM project WHERE workspaceId = ?")
      .bind(workspaceId)
      .first<{ c: number }>();
    expect(count?.c).toBe(1);
  });

  it("still lets an admin duplicate while the policy is off", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    const res = await duplicateProjectApp(ADMIN).fetch(
      jsonRequest("POST", `/projects/${memberOwnedProjectId}/duplicate`, { name: "Copy" })
    );

    expect(res.status).toBe(201);
  });

  it("resolves the workspace from the project rather than a route parameter", async () => {
    const seededId = await seedProject(d1, workspaceId, { name: "Directly Seeded" });
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    const res = await duplicateProjectApp(ADMIN).fetch(
      jsonRequest("POST", `/projects/${seededId}/duplicate`, { name: "Copy" })
    );

    expect(res.status).toBe(201);
  });
});

describe("PATCH /workspaces/:workspaceId — policy updates", () => {
  let workspaceId: string;

  beforeEach(async () => {
    workspaceId = await seedPolicyWorkspace();
  });

  it("persists a policy change made by an admin", async () => {
    const res = await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, {
        policy: { allowMemberProjectCreation: false },
      })
    );

    expect(res.status).toBe(200);
    const body = await readJson<{ workspace: { policy: { allowMemberProjectCreation: boolean } } }>(
      res
    );
    expect(body.workspace.policy.allowMemberProjectCreation).toBe(false);
    expect(JSON.parse((await getStoredPolicy(workspaceId)) ?? "{}")).toMatchObject({
      allowMemberProjectCreation: false,
    });
  });

  it("takes effect on the very next create attempt", async () => {
    await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, {
        policy: { allowMemberProjectCreation: false },
      })
    );

    const res = await createProjectApp(MEMBER).fetch(
      jsonRequest("POST", `/workspaces/${workspaceId}/projects`, { name: "After Toggle" })
    );

    expect(res.status).toBe(403);
  });

  it("merges into the stored policy instead of replacing it", async () => {
    await setStoredPolicy(workspaceId, {
      allowMemberProjectCreation: true,
      someOtherToggle: true,
    });

    await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, {
        policy: { allowMemberProjectCreation: false },
      })
    );

    const stored = JSON.parse((await getStoredPolicy(workspaceId)) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(stored.allowMemberProjectCreation).toBe(false);
    expect(stored.someOtherToggle).toBe(true);
  });

  it("merges into a NULL column without losing the update", async () => {
    expect(await getStoredPolicy(workspaceId)).toBeNull();

    await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, {
        policy: { allowMemberProjectCreation: false },
      })
    );

    expect(JSON.parse((await getStoredPolicy(workspaceId)) ?? "{}")).toMatchObject({
      allowMemberProjectCreation: false,
    });
  });

  it("leaves the policy untouched when a request updates only other fields", async () => {
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, { name: "Renamed Workspace" })
    );

    expect(JSON.parse((await getStoredPolicy(workspaceId)) ?? "{}")).toMatchObject({
      allowMemberProjectCreation: false,
    });
  });

  it("rejects an unknown policy key rather than silently dropping it", async () => {
    const res = await workspaceApp(ADMIN).fetch(
      jsonRequest("PATCH", `/workspaces/${workspaceId}`, {
        policy: { allowMemberProjektCreation: false },
      })
    );

    expect(res.status).toBe(400);
  });
});

describe("GET /workspaces/:workspaceId — policy on the wire", () => {
  it("returns a fully-resolved policy object for a never-configured workspace", async () => {
    const workspaceId = await seedPolicyWorkspace();

    const res = await workspaceApp(MEMBER).fetch(jsonRequest("GET", `/workspaces/${workspaceId}`));
    const body = await readJson<{ workspace: { policy: unknown } }>(res);

    expect(body.workspace.policy).toEqual({ allowMemberProjectCreation: true });
  });

  it("reflects a stored policy", async () => {
    const workspaceId = await seedPolicyWorkspace();
    await setStoredPolicy(workspaceId, { allowMemberProjectCreation: false });

    const res = await workspaceApp(MEMBER).fetch(jsonRequest("GET", `/workspaces/${workspaceId}`));
    const body = await readJson<{ workspace: { policy: unknown } }>(res);

    expect(body.workspace.policy).toEqual({ allowMemberProjectCreation: false });
  });

  it("resolves a corrupt column to the defaults rather than failing the request", async () => {
    const workspaceId = await seedPolicyWorkspace();
    await d1
      .prepare("UPDATE workspace SET policy = ? WHERE id = ?")
      .bind("{not json", workspaceId)
      .run();

    const res = await workspaceApp(MEMBER).fetch(jsonRequest("GET", `/workspaces/${workspaceId}`));

    expect(res.status).toBe(200);
    const body = await readJson<{ workspace: { policy: unknown } }>(res);
    expect(body.workspace.policy).toEqual({ allowMemberProjectCreation: true });
  });
});
