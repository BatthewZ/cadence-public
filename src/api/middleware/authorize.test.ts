/// <reference types="@cloudflare/workers-types" />
import type { SQL } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../../db";
import { createDb } from "../../db";
import type { ApiToken } from "../../db/schema";
import { notification } from "../../db/schema/notification";
import { project } from "../../db/schema/project";
import { task } from "../../db/schema/task";
import type { AppEnv } from "../env";
import type { ProjectResource } from "../lib/access";
import { currentProjectAccess } from "../lib/access";
import {
  createTestD1,
  fakeAuth,
  fakeEnv,
  fakePat,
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
  type TestUserFixture,
} from "../test-utils";
import {
  enforceTokenWorkspaceWideAccess,
  requireAccess,
  requireReadScopeForResource,
  requireTokenScope,
  requireWorkspaceMember,
  requireWorkspaceRole,
  requireWriteScopeForResource,
  tokenAllowsProject,
  tokenProjectAllowList,
  tokenProjectScopeFilter,
  tokenWorkspaceScopeFilter,
  visibleProjectsFilter,
} from "./authorize";

const OWNER = makeTestUser("owner", "Owner");
const ADMIN = makeTestUser("admin", "Admin");
const VIEWER = makeTestUser("viewer", "Viewer");
const UNASSIGNED = makeTestUser("unassigned", "Unassigned");
const OUTSIDER = makeTestUser("outsider", "Outsider");

let d1: D1Database;
let dispose: () => Promise<void>;
let db: Database;
let workspaceId: string;
let otherWorkspaceId: string;
let projectId: string;
let siblingProjectId: string;
let taskId: string;
let ids: Record<ProjectResource, string>;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  db = createDb(d1);
  for (const user of [OWNER, ADMIN, VIEWER, UNASSIGNED, OUTSIDER]) await seedUser(d1, user);

  workspaceId = await seedWorkspace(d1, OWNER.id, { slug: "home" });
  otherWorkspaceId = await seedWorkspace(d1, OWNER.id, { slug: "other" });
  await seedWorkspaceMember(d1, workspaceId, ADMIN.id, "admin");
  await seedWorkspaceMember(d1, workspaceId, VIEWER.id, "member");
  await seedWorkspaceMember(d1, workspaceId, UNASSIGNED.id, "member");

  projectId = await seedProject(d1, workspaceId);
  siblingProjectId = await seedProject(d1, workspaceId);
  await seedProjectMember(d1, projectId, VIEWER.id, "viewer");

  const taskGroup = await seedTaskGroup(d1, projectId);
  taskId = await seedTask(d1, projectId, taskGroup);
  await seedTask(d1, siblingProjectId, await seedTaskGroup(d1, siblingProjectId));
  ids = {
    project: projectId,
    task: taskId,
    taskGroup,
    subtask: await seedSubtask(d1, taskId),
    comment: await seedComment(d1, taskId, OWNER.id),
  };
});

afterAll(async () => {
  await dispose();
});

const fakeToken = (overrides: Partial<ApiToken>): ApiToken =>
  fakePat({ userId: OWNER.id, scopes: "[]", ...overrides });

type Caller = { user: TestUserFixture | null; token?: ApiToken | null };

function createApp(guard: MiddlewareHandler<AppEnv>, { user, token = null }: Caller, path = "/") {
  const app = new Hono<AppEnv>();
  app.use("*", user ? fakeAuth(d1, user, { apiToken: token }) : fakeEnv(d1));
  app.all(path, guard, (c) => c.json({ ok: true }));
  return app;
}

async function answer(app: Hono<AppEnv>, url: string) {
  const res = await app.request(url);
  const { error } = await res.json<{ error?: string }>();
  return [res.status, error];
}

const ALLOWED = [200, undefined];
const FORBIDDEN = [403, "Forbidden"];
const NOT_FOUND = [404, "Not found"];
const UNAUTHORIZED = [401, "Unauthorized"];

describe("requireWorkspaceMember and requireWorkspaceRole", () => {
  const ask = (guard: MiddlewareHandler<AppEnv>, caller: Caller) =>
    answer(createApp(guard, caller, "/workspaces/:workspaceId"), `/workspaces/${workspaceId}`);

  it("answers 401 without a user", async () => {
    expect(await ask(requireWorkspaceMember(), { user: null })).toEqual(UNAUTHORIZED);
    expect(await ask(requireWorkspaceRole("owner"), { user: null })).toEqual(UNAUTHORIZED);
  });

  it("admits any member, and only the listed roles", async () => {
    expect(await ask(requireWorkspaceMember(), { user: UNASSIGNED })).toEqual(ALLOWED);
    expect(await ask(requireWorkspaceMember(), { user: OUTSIDER })).toEqual(FORBIDDEN);
    expect(await ask(requireWorkspaceRole("owner", "admin"), { user: ADMIN })).toEqual(ALLOWED);
    expect(await ask(requireWorkspaceRole("owner"), { user: ADMIN })).toEqual(FORBIDDEN);
  });

  it("refuses a token bound to another workspace its user owns", async () => {
    for (const guard of [requireWorkspaceMember(), requireWorkspaceRole("owner")]) {
      const own = { user: OWNER, token: fakeToken({ workspaceId }) };
      const foreign = { user: OWNER, token: fakeToken({ workspaceId: otherWorkspaceId }) };
      expect(await ask(guard, own)).toEqual(ALLOWED);
      expect(await ask(guard, foreign)).toEqual(FORBIDDEN);
    }
  });
});

const RESOURCES: ProjectResource[] = ["project", "task", "subtask", "comment", "taskGroup"];

describe.each(RESOURCES)("requireAccess for a %s", (resource) => {
  const path = `/things/:${resource}Id`;
  const ask = (guard: MiddlewareHandler<AppEnv>, caller: Caller, id = ids[resource]) =>
    answer(createApp(guard, caller, path), `/things/${id}`);

  it("answers 401 before looking anything up", async () => {
    expect(await ask(requireAccess(resource), { user: null }, "missing")).toEqual(UNAUTHORIZED);
  });

  it("answers 404 when it does not exist", async () => {
    expect(await ask(requireAccess(resource), { user: OWNER }, "missing")).toEqual(NOT_FOUND);
  });

  it("answers 403 when it exists and the person has no access", async () => {
    expect(await ask(requireAccess(resource), { user: OUTSIDER })).toEqual(FORBIDDEN);
    expect(await ask(requireAccess(resource), { user: UNASSIGNED })).toEqual(FORBIDDEN);
  });

  it("admits any role by default and only the listed roles otherwise", async () => {
    expect(await ask(requireAccess(resource), { user: VIEWER })).toEqual(ALLOWED);
    expect(await ask(requireAccess(resource, "admin", "member"), { user: VIEWER })).toEqual(
      FORBIDDEN
    );
    expect(await ask(requireAccess(resource, "admin", "member"), { user: OWNER })).toEqual(ALLOWED);
  });

  it("admits only tokens bound to its workspace and project", async () => {
    const guard = requireAccess(resource);
    const withToken = (overrides: Partial<ApiToken>) =>
      ask(guard, { user: OWNER, token: fakeToken({ workspaceId, ...overrides }) });
    const selected = (id: string) => ({
      projectScope: "selected",
      projectIds: JSON.stringify([id]),
    });
    expect(await withToken({})).toEqual(ALLOWED);
    expect(await withToken(selected(projectId))).toEqual(ALLOWED);
    expect(await withToken(selected(siblingProjectId))).toEqual(FORBIDDEN);
    expect(await withToken({ workspaceId: otherWorkspaceId })).toEqual(FORBIDDEN);
  });

  it("hands the resolved access to the handler", async () => {
    const app = new Hono<AppEnv>();
    app.use("*", fakeAuth(d1, VIEWER));
    app.get(path, requireAccess(resource), (c) => c.json(currentProjectAccess(c)));
    const res = await app.request(`/things/${ids[resource]}`);
    expect(await res.json()).toEqual({
      role: "viewer",
      source: "project",
      project: { id: projectId, workspaceId },
    });
  });
});

describe("requireTokenScope", () => {
  it("passes when the token carries the exact required scope", async () => {
    const app = createApp(
      requireTokenScope("task:write"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:write"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("returns 403 with a descriptive message when the scope is missing", async () => {
    const app = createApp(
      requireTokenScope("task:write"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:read"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Insufficient scope: requires task:write");
  });

  it("is a no-op for cookie auth (no apiToken in context)", async () => {
    const app = createApp(requireTokenScope("task:write"), { user: OWNER, token: null }, "/");

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("honors the write:* aggregate", async () => {
    const app = createApp(
      requireTokenScope("task:write"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["write:*"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("does NOT honor write:* for :delete scopes (heightened action)", async () => {
    const app = createApp(
      requireTokenScope("task:delete"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["write:*"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(403);
  });
});

describe("requireWriteScopeForResource", () => {
  it("does not check scope on GET (read-scope factory handles that direction)", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify([]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("requires <resource>:write on POST", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:read"]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "POST" });
    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Insufficient scope: requires task:write");
  });

  it("requires <resource>:write on PATCH and PUT", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:write"]) }),
      },
      "/"
    );

    const patchRes = await app.request("/", { method: "PATCH" });
    expect(patchRes.status).toBe(200);

    const putRes = await app.request("/", { method: "PUT" });
    expect(putRes.status).toBe(200);
  });

  it("refuses PATCH and PUT when the token lacks <resource>:write", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:read"]) }),
      },
      "/"
    );

    const patchRes = await app.request("/", { method: "PATCH" });
    expect(patchRes.status).toBe(403);
    expect((await patchRes.json<{ error: string }>()).error).toBe(
      "Insufficient scope: requires task:write"
    );

    const putRes = await app.request("/", { method: "PUT" });
    expect(putRes.status).toBe(403);
    expect((await putRes.json<{ error: string }>()).error).toBe(
      "Insufficient scope: requires task:write"
    );
  });

  it("requires <resource>:delete on DELETE when allowDelete is true", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task", allowDelete: true }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:write"]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "DELETE" });
    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Insufficient scope: requires task:delete");
  });

  it("passes DELETE with the proper task:delete scope", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task", allowDelete: true }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:delete"]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "DELETE" });
    expect(res.status).toBe(200);
  });

  it("falls back to <resource>:write on DELETE when allowDelete is unset", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "label" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["label:write"]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "DELETE" });
    expect(res.status).toBe(200);
  });

  it("refuses DELETE without <resource>:write when allowDelete is unset", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "webhook" }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["webhook:read"]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "DELETE" });
    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Insufficient scope: requires webhook:write");
  });

  it("is a no-op for cookie auth on any method", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task", allowDelete: true }),
      { user: OWNER, token: null },
      "/"
    );

    const postRes = await app.request("/", { method: "POST" });
    expect(postRes.status).toBe(200);

    const deleteRes = await app.request("/", { method: "DELETE" });
    expect(deleteRes.status).toBe(200);
  });

  it("honors write:* aggregate on POST/PUT/PATCH but not on opt-in DELETE", async () => {
    const app = createApp(
      requireWriteScopeForResource({ resource: "task", allowDelete: true }),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["write:*"]) }),
      },
      "/"
    );

    const postRes = await app.request("/", { method: "POST" });
    expect(postRes.status).toBe(200);

    const deleteRes = await app.request("/", { method: "DELETE" });
    expect(deleteRes.status).toBe(403);
  });
});

describe("requireReadScopeForResource", () => {
  it("requires <resource>:read on GET", async () => {
    const app = createApp(
      requireReadScopeForResource("task"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:write"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(403);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("Insufficient scope: requires task:read");
  });

  it("passes GET with the proper read scope", async () => {
    const app = createApp(
      requireReadScopeForResource("task"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["task:read"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("honors the read:* aggregate", async () => {
    const app = createApp(
      requireReadScopeForResource("task"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify(["read:*"]) }),
      },
      "/"
    );

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });

  it("does not gate non-safe methods (write factory's responsibility)", async () => {
    const app = createApp(
      requireReadScopeForResource("task"),
      {
        user: OWNER,
        token: fakeToken({ scopes: JSON.stringify([]) }),
      },
      "/"
    );

    const res = await app.request("/", { method: "POST" });
    expect(res.status).toBe(200);
  });

  it("is a no-op for cookie auth", async () => {
    const app = createApp(requireReadScopeForResource("task"), { user: OWNER, token: null }, "/");

    const res = await app.request("/");
    expect(res.status).toBe(200);
  });
});

describe("tokenAllowsProject (shared PAT binding policy)", () => {
  const projAlpha = { id: "proj_alpha", workspaceId: "ws_alpha" };

  it("is a no-op for cookie auth (null and undefined token)", () => {
    expect(tokenAllowsProject(null, projAlpha)).toBe(true);
    expect(tokenAllowsProject(undefined, projAlpha)).toBe(true);
  });

  it("allows an `all` token inside its own workspace", () => {
    expect(
      tokenAllowsProject(fakeToken({ workspaceId: "ws_alpha", projectScope: "all" }), projAlpha)
    ).toBe(true);
  });

  it("denies an `all` token acting on a project in another workspace", () => {
    expect(
      tokenAllowsProject(fakeToken({ workspaceId: "ws_beta", projectScope: "all" }), projAlpha)
    ).toBe(false);
  });

  it("allows a `selected` token listing the project", () => {
    expect(
      tokenAllowsProject(
        fakeToken({
          workspaceId: "ws_alpha",
          projectScope: "selected",
          projectIds: JSON.stringify(["proj_alpha", "proj_other"]),
        }),
        projAlpha
      )
    ).toBe(true);
  });

  it("denies a `selected` token that omits the project", () => {
    expect(
      tokenAllowsProject(
        fakeToken({
          workspaceId: "ws_alpha",
          projectScope: "selected",
          projectIds: JSON.stringify(["proj_other"]),
        }),
        projAlpha
      )
    ).toBe(false);
  });

  it("fails closed on a missing, empty or corrupt selected list", () => {
    for (const projectIds of [null, "", "not json", '{"not":"an array"}', "[]"]) {
      expect(
        tokenAllowsProject(
          fakeToken({
            workspaceId: "ws_alpha",
            projectScope: "selected",
            projectIds,
          }),
          projAlpha
        )
      ).toBe(false);
    }
  });

  it("denies an unknown projectScope value (forward fail-closed)", () => {
    expect(
      tokenAllowsProject(
        fakeToken({
          workspaceId: "ws_alpha",
          projectScope: "future_mode",
          projectIds: JSON.stringify(["proj_alpha"]),
        }),
        projAlpha
      )
    ).toBe(false);
  });

  it("requires BOTH halves — right project, wrong workspace is still a deny", () => {
    expect(
      tokenAllowsProject(
        fakeToken({
          workspaceId: "ws_beta",
          projectScope: "selected",
          projectIds: JSON.stringify(["proj_alpha"]),
        }),
        projAlpha
      )
    ).toBe(false);
  });
});

async function contextWithToken(token: ApiToken | null): Promise<Context<AppEnv>> {
  let captured: Context<AppEnv> | null = null;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("requestId", "allowlist-test");
    c.set("apiToken", token);
    await next();
  });
  app.get("/", (c) => {
    captured = c;
    return c.body(null, 204);
  });
  await app.request("/");
  if (!captured) throw new Error("context was never captured");
  return captured;
}

function compile(fragment: SQL | undefined): { sql: string; params: unknown[] } {
  if (!fragment) throw new Error("expected a SQL fragment, got undefined");
  const query = new SQLiteAsyncDialect().sqlToQuery(fragment);
  return { sql: query.sql, params: query.params };
}

describe("tokenProjectAllowList", () => {
  it("returns null (unrestricted) for cookie auth", () => {
    expect(tokenProjectAllowList(null)).toBeNull();
    expect(tokenProjectAllowList(undefined)).toBeNull();
  });

  it("returns null (unrestricted) for a projectScope: 'all' token", () => {
    expect(tokenProjectAllowList(fakeToken({ projectScope: "all" }))).toBeNull();
  });

  it("returns the explicit list for a projectScope: 'selected' token", () => {
    expect(
      tokenProjectAllowList(
        fakeToken({
          projectScope: "selected",
          projectIds: JSON.stringify(["proj_a", "proj_b"]),
        })
      )
    ).toEqual(["proj_a", "proj_b"]);
  });

  it("returns an EMPTY array — never null — for a missing or corrupt list", () => {
    for (const projectIds of [null, "", "not json", '{"not":"an array"}', "[]"]) {
      expect(tokenProjectAllowList(fakeToken({ projectScope: "selected", projectIds }))).toEqual(
        []
      );
    }
  });

  it("returns an empty array for an unknown projectScope (forward fail-closed)", () => {
    expect(
      tokenProjectAllowList(
        fakeToken({
          projectScope: "future_mode",
          projectIds: JSON.stringify(["proj_a"]),
        })
      )
    ).toEqual([]);
  });
});

describe("tokenProjectAllowList agrees with tokenAllowsProject", () => {
  const cases: Array<{ label: string; token: ApiToken }> = [
    { label: "all", token: fakeToken({ workspaceId: "ws_alpha", projectScope: "all" }) },
    {
      label: "selected containing the project",
      token: fakeToken({
        workspaceId: "ws_alpha",
        projectScope: "selected",
        projectIds: JSON.stringify(["proj_alpha"]),
      }),
    },
    {
      label: "selected omitting the project",
      token: fakeToken({
        workspaceId: "ws_alpha",
        projectScope: "selected",
        projectIds: JSON.stringify(["proj_other"]),
      }),
    },
    {
      label: "selected with a corrupt list",
      token: fakeToken({
        workspaceId: "ws_alpha",
        projectScope: "selected",
        projectIds: "not json",
      }),
    },
    {
      label: "selected with an empty list",
      token: fakeToken({
        workspaceId: "ws_alpha",
        projectScope: "selected",
        projectIds: "[]",
      }),
    },
    {
      label: "unknown scope mode",
      token: fakeToken({ workspaceId: "ws_alpha", projectScope: "future_mode" }),
    },
  ];

  for (const { label, token } of cases) {
    it(`matches for a ${label} token`, () => {
      const list = tokenProjectAllowList(token);
      for (const id of ["proj_alpha", "proj_other", "proj_absent"]) {
        const viaList = list === null || list.includes(id);
        const viaPredicate = tokenAllowsProject(token, {
          id,
          workspaceId: "ws_alpha",
        });
        expect(viaList, `${label}: enumeration and predicate disagree about ${id}`).toBe(
          viaPredicate
        );
      }
    });
  }

  it("matches for a cookie session (no token)", () => {
    expect(tokenProjectAllowList(null)).toBeNull();
    expect(tokenAllowsProject(null, { id: "any", workspaceId: "ws_alpha" })).toBe(true);
  });
});

describe("tokenProjectAllowList does NOT encode the workspace half", () => {
  const foreignProject = { id: "proj_alpha", workspaceId: "ws_alpha" };

  it("says 'unrestricted' for an all-scope token bound to another workspace", () => {
    const t = fakeToken({ workspaceId: "ws_beta", projectScope: "all" });
    expect(tokenProjectAllowList(t)).toBeNull();
    expect(tokenAllowsProject(t, foreignProject)).toBe(false);
  });

  it("says 'allowed' for a selected token listing a project in another workspace", () => {
    const t = fakeToken({
      workspaceId: "ws_beta",
      projectScope: "selected",
      projectIds: JSON.stringify(["proj_alpha"]),
    });
    expect(tokenProjectAllowList(t)).toContain("proj_alpha");
    expect(tokenAllowsProject(t, foreignProject)).toBe(false);
  });
});

describe("tokenWorkspaceScopeFilter", () => {
  it("emits NO fragment for a cookie session", async () => {
    const c = await contextWithToken(null);
    expect(tokenWorkspaceScopeFilter(c, notification.workspaceId)).toBeUndefined();
  });

  it("restricts to the token's workspace even for a projectScope: 'all' token", async () => {
    const c = await contextWithToken(fakeToken({ workspaceId: "ws_alpha", projectScope: "all" }));
    const { sql: text, params } = compile(tokenWorkspaceScopeFilter(c, notification.workspaceId));
    expect(text).toContain('"notification"."workspaceId" = ?');
    expect(params).toEqual(["ws_alpha"]);
  });

  it("binds to whichever workspace-id column the caller passes", async () => {
    const c = await contextWithToken(fakeToken({ workspaceId: "ws_alpha" }));
    expect(compile(tokenWorkspaceScopeFilter(c, project.workspaceId)).sql).toContain(
      '"project"."workspaceId" = ?'
    );
  });
});

describe("tokenProjectScopeFilter", () => {
  it("adds nothing for a cookie session or an all-projects token", async () => {
    expect(tokenProjectScopeFilter(await contextWithToken(null), project.id)).toBeUndefined();
    const all = await contextWithToken(fakeToken({ projectScope: "all" }));
    expect(tokenProjectScopeFilter(all, project.id)).toBeUndefined();
  });

  it("applies to whichever project-id column the query has", async () => {
    const c = await contextWithToken(
      fakeToken({ projectScope: "selected", projectIds: JSON.stringify([projectId]) })
    );
    const rows = await db
      .select({ id: task.id })
      .from(task)
      .where(tokenProjectScopeFilter(c, task.projectId));
    expect(rows).toEqual([{ id: taskId }]);
  });
});

describe("visibleProjectsFilter", () => {
  async function visibleTo(user: TestUserFixture, token: ApiToken | null = null) {
    const app = new Hono<AppEnv>();
    app.use("*", fakeAuth(d1, user, { apiToken: token }));
    app.get("/workspaces/:workspaceId/projects", requireWorkspaceMember(), async (c) => {
      const rows = await db
        .select({ id: project.id })
        .from(project)
        .where(and(eq(project.workspaceId, workspaceId), visibleProjectsFilter(c, project.id)));
      return c.json(rows.map((row) => row.id).sort());
    });
    const res = await app.request(`/workspaces/${workspaceId}/projects`);
    return res.json<string[]>();
  }
  const both = () => [projectId, siblingProjectId].sort();
  const selected = (...ids: string[]) =>
    fakeToken({ workspaceId, projectScope: "selected", projectIds: JSON.stringify(ids) });

  it("shows owners and admins every project", async () => {
    expect(await visibleTo(OWNER)).toEqual(both());
    expect(await visibleTo(ADMIN)).toEqual(both());
  });

  it("shows a member only the projects they are on", async () => {
    expect(await visibleTo(VIEWER)).toEqual([projectId]);
    expect(await visibleTo(UNASSIGNED)).toEqual([]);
  });

  it("narrows an owner's token to its selected projects", async () => {
    expect(await visibleTo(OWNER, selected(siblingProjectId))).toEqual([siblingProjectId]);
    expect(await visibleTo(OWNER, selected())).toEqual([]);
  });

  it("never lets a token's list widen what its member sees", async () => {
    expect(await visibleTo(VIEWER, selected(projectId, siblingProjectId))).toEqual([projectId]);
    expect(await visibleTo(VIEWER, selected(siblingProjectId))).toEqual([]);
  });

  it("works for a token that selects more projects than D1 binds parameters", async () => {
    const absent = Array.from({ length: 120 }, (_, i) => `absent-${i}`);
    expect(await visibleTo(VIEWER, selected(...absent, projectId))).toEqual([projectId]);
  });

  it("throws when no workspace guard ran", async () => {
    const c = await contextWithToken(null);
    expect(() => visibleProjectsFilter(c, project.id)).toThrow(/requireWorkspaceMember/);
  });
});

describe("enforceTokenWorkspaceWideAccess", () => {
  it("permits a cookie session", async () => {
    const c = await contextWithToken(null);
    expect(enforceTokenWorkspaceWideAccess(c)).toBeNull();
  });

  it("permits a projectScope: 'all' token", async () => {
    const c = await contextWithToken(fakeToken({ projectScope: "all" }));
    expect(enforceTokenWorkspaceWideAccess(c)).toBeNull();
  });

  it("refuses a projectScope: 'selected' token with the generic 403", async () => {
    const c = await contextWithToken(
      fakeToken({
        projectScope: "selected",
        projectIds: JSON.stringify(["proj_a"]),
      })
    );
    const res = enforceTokenWorkspaceWideAccess(c);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(403);
    await expect(res!.json()).resolves.toMatchObject({ error: "Forbidden" });
  });

  it("refuses a selected token even when its list is empty", async () => {
    const c = await contextWithToken(fakeToken({ projectScope: "selected", projectIds: "[]" }));
    expect(enforceTokenWorkspaceWideAccess(c)?.status).toBe(403);
  });
});
