/// <reference types="@cloudflare/workers-types" />
import type { Context } from "hono";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../../db";
import { createDb } from "../../db";
import { project } from "../../db/schema/project";
import type { AppEnv } from "../env";
import {
  createTestD1,
  makeTestUser,
  seedComment,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskGroup,
  seedUser,
  seedWorkspace,
  seedWorkspaceMember,
} from "../test-utils";
import type { ProjectResource } from "./access";
import {
  currentProjectAccess,
  currentWorkspaceMembership,
  inIdList,
  resolveAccess,
} from "./access";

const OWNER = makeTestUser("owner", "Owner");
const WORKSPACE_ADMIN = makeTestUser("workspace-admin", "Workspace Admin");
const PROJECT_ADMIN = makeTestUser("project-admin", "Project Admin");
const PROJECT_MEMBER = makeTestUser("project-member", "Project Member");
const PROJECT_VIEWER = makeTestUser("project-viewer", "Project Viewer");
const WORKSPACE_MEMBER = makeTestUser("workspace-member", "Workspace Member");
const OFFBOARDED = makeTestUser("offboarded", "Offboarded");
const OTHER_WORKSPACE_OWNER = makeTestUser("other-owner", "Other Owner");

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;
let workspaceId: string;
let projectId: string;
let ids: Record<ProjectResource, string>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  db = createDb(d1);
  for (const user of [
    OWNER,
    WORKSPACE_ADMIN,
    PROJECT_ADMIN,
    PROJECT_MEMBER,
    PROJECT_VIEWER,
    WORKSPACE_MEMBER,
    OFFBOARDED,
    OTHER_WORKSPACE_OWNER,
  ]) {
    await seedUser(d1, user);
  }

  const otherWorkspaceId = await seedWorkspace(d1, OTHER_WORKSPACE_OWNER.id, { slug: "other" });
  await seedProject(d1, otherWorkspaceId);

  workspaceId = await seedWorkspace(d1, OWNER.id);
  await seedWorkspaceMember(d1, workspaceId, WORKSPACE_ADMIN.id, "admin");
  for (const user of [PROJECT_ADMIN, PROJECT_MEMBER, PROJECT_VIEWER, WORKSPACE_MEMBER]) {
    await seedWorkspaceMember(d1, workspaceId, user.id, "member");
  }

  projectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, PROJECT_ADMIN.id, "admin");
  await seedProjectMember(d1, projectId, PROJECT_MEMBER.id, "member");
  await seedProjectMember(d1, projectId, PROJECT_VIEWER.id, "viewer");
  await seedProjectMember(d1, projectId, OFFBOARDED.id, "admin");

  const taskGroup = await seedTaskGroup(d1, projectId);
  const task = await seedTask(d1, projectId, taskGroup);
  ids = {
    project: projectId,
    task,
    taskGroup,
    subtask: await seedSubtask(d1, task),
    comment: await seedComment(d1, task, PROJECT_MEMBER.id),
  };
});

afterAll(async () => {
  await dispose();
});

const RESOURCES: ProjectResource[] = ["project", "task", "subtask", "comment", "taskGroup"];

describe.each(RESOURCES)("resolveAccess for a %s", (resource) => {
  const resolveFor = (userId: string) => resolveAccess(db, resource, ids[resource], userId);

  it("reports an id that does not exist as not found", async () => {
    expect(await resolveAccess(db, resource, "no-such-id", OWNER.id)).toEqual({ found: false });
  });

  it.each([OWNER, WORKSPACE_ADMIN])(
    "makes $name a project admin through the workspace",
    async (user) => {
      expect(await resolveFor(user.id)).toEqual({
        found: true,
        access: { role: "admin", source: "workspace", project: { id: projectId, workspaceId } },
      });
    }
  );

  it.each([
    [PROJECT_ADMIN, "admin"],
    [PROJECT_MEMBER, "member"],
    [PROJECT_VIEWER, "viewer"],
  ] as const)("gives $name exactly their project role", async (user, role) => {
    expect(await resolveFor(user.id)).toEqual({
      found: true,
      access: { role, source: "project", project: { id: projectId, workspaceId } },
    });
  });

  it.each([
    ["a workspace member who is not on the project", WORKSPACE_MEMBER.id],
    ["a project admin whose workspace membership is gone", OFFBOARDED.id],
    ["the owner of another workspace", OTHER_WORKSPACE_OWNER.id],
    ["an unknown user", "no-such-user"],
  ])("finds it but grants nothing to %s", async (_who, userId) => {
    expect(await resolveFor(userId)).toEqual({ found: true, access: null });
  });
});

describe("inIdList", () => {
  const visible = (list: string[]) =>
    db.select({ id: project.id }).from(project).where(inIdList(project.id, list));

  it("matches the listed ids among more than D1 could bind one by one", async () => {
    const filler = Array.from({ length: 500 }, (_, i) => `absent-${i}`);
    expect(await visible([...filler, projectId])).toEqual([{ id: projectId }]);
  });

  it("matches nothing for an empty list", async () => {
    expect(await visible([])).toEqual([]);
  });

  it("treats quotes and commas in an id as part of the id", async () => {
    expect(await visible([`","${projectId}`, `${projectId}"]`])).toEqual([]);
  });
});

describe("reading access that no guard resolved", () => {
  async function errorFrom(read: (c: Context<AppEnv>) => unknown): Promise<string> {
    let message = "";
    const app = new Hono<AppEnv>();
    app.get("/", (c) => c.json(read(c) ?? null));
    app.onError((error, c) => {
      message = error.message;
      return c.body(null, 500);
    });
    await app.request("/");
    return message;
  }

  it("throws for project access", async () => {
    expect(await errorFrom(currentProjectAccess)).toMatch(/requireAccess/);
  });

  it("throws for workspace membership", async () => {
    expect(await errorFrom(currentWorkspaceMembership)).toMatch(/requireWorkspaceMember/);
  });
});
