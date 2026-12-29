/// <reference types="@cloudflare/workers-types" />
import fs from "node:fs";

import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ApiToken } from "../../db/schema";
import { CURRENT_TOS_VERSION } from "../../shared/constants/legal";
import { TOKEN_SCOPES, type TokenScope } from "../../shared/constants/token-scopes";
import type { AppEnv } from "../env";
import { hashToken } from "../lib/api-tokens";
import {
  createTestD1WithR2,
  fakeAuth,
  fakeCoverPngFile,
  fakeEnv,
  fakePat,
  makeTestUser,
  seedComment,
  seedInvitation,
  seedLabel,
  seedProject,
  seedProjectMember,
  seedSubtask,
  seedTask,
  seedTaskActivity,
  seedTaskGroup,
  seedTeam,
  seedTeamMember,
  seedUser,
  seedWebhook,
  seedWorkspace,
  seedWorkspaceMember,
  TEST_TOKEN_HASH_PEPPER,
} from "../test-utils";
import api, { apiSpec } from "./index";
import {
  makeExportFile,
  makeGroup,
  makeProject,
  makeTask,
} from "./workspaces/import/test-fixtures";

type Route = (typeof api.routes)[number];
type Endpoint = { method: string; path: string; name: string };

const PEOPLE_BY_RISING_ACCESS = [
  "outsider",
  "former workspace member",
  "workspace member",
  "project viewer",
  "project member",
  "project admin",
  "workspace admin",
  "workspace owner",
] as const;
type Person = (typeof PEOPLE_BY_RISING_ACCESS)[number];

type ProjectRoleNeeded = "project viewer" | "project member" | "project admin";
type WorkspaceRoleNeeded = "workspace member" | "workspace admin" | "workspace owner";

type Request = { target?: Record<string, string>; query?: string; body?: unknown };
type TokenReach = "everything" | "another project" | "another workspace";

type HandlerCase = Request & {
  who: Person | "anyone";
  tokenFor?: TokenReach;
  gets: number;
  shows?: string;
  omits?: string;
};

type NarrowedToken =
  | "handler filters its rows"
  | "handler answers 403"
  | "handler answers 404"
  | "workspace data only"
  | "open on purpose";

type NarrowedTokenRule =
  | { narrowedToken: Exclude<NarrowedToken, "open on purpose"> }
  | {
      narrowedToken: "open on purpose";
      openBecause: string;
      countsEveryProject?: readonly string[];
    };

type HandlerRule =
  | { handlerRule: string; handlerCases: HandlerCase[] }
  | { handlerRule?: never; handlerCases?: never };

type RouteAccess = HandlerRule &
  (
    | { least: "anyone"; because: string }
    | { least: "signed in" | WorkspaceRoleNeeded; scope: "no token may" }
    | {
        least: ProjectRoleNeeded;
        scope: TokenScope | readonly TokenScope[];
        leastWhenOnlyAdminsCreateProjects?: Person;
      }
    | (NarrowedTokenRule & {
        least: "signed in" | WorkspaceRoleNeeded;
        scope: TokenScope | readonly TokenScope[] | "none";
        realRequest?: Request & { gets?: number };
        changeShownBy?: string;
        leastWhenOnlyAdminsCreateProjects?: Person;
      })
  );

const idOf = (person: Person) => `walk-${person.replaceAll(" ", "-")}`;

const HOME = "walk-home";
const RESTRICTED = "walk-restricted";
const OTHER_WORKSPACE = "walk-other-workspace";
const DOOMED_WORKSPACE = "walk-doomed-workspace";
const HIDDEN = "walk-hidden";
const OTHER_PROJECT = "walk-other-project";
const FEED_TOKEN = "cdn_cal_walk-";
const STATE = { tab: "board", params: {} };

function formWith(file: File): FormData {
  const form = new FormData();
  form.append("file", file);
  return form;
}

function exportWithOneTask(): File {
  const group = makeGroup();
  const project = makeProject({ taskGroups: [group], tasks: [makeTask(group.id)] });
  return new File([JSON.stringify(makeExportFile({ projects: [project] }))], "export.json", {
    type: "application/json",
  });
}

const ROUTES: Record<string, RouteAccess> = {
  "GET /auth/*": { least: "anyone", because: "Better Auth signs people in here" },
  "POST /auth/*": { least: "anyone", because: "Better Auth signs people in here" },
  "GET /config": { least: "anyone", because: "the sign-in page needs it" },
  "GET /openapi.json": { least: "anyone", because: "published documentation" },
  "GET /invitations/:token": {
    least: "anyone",
    because: "the invitation token is the credential",
  },
  "GET /calendar/feed/:token": {
    least: "anyone",
    because: "the feed token is the credential",
    handlerRule: "the feed holds only projects its owner may see",
    handlerCases: [
      { who: "anyone", target: { token: `${FEED_TOKEN}nobody` }, gets: 404 },
      { who: "anyone", target: { token: `${FEED_TOKEN}member` }, gets: 200, omits: HIDDEN },
      { who: "anyone", target: { token: `${FEED_TOKEN}owner` }, gets: 200, shows: HIDDEN },
    ],
  },

  "GET /me": { least: "signed in", scope: "none", narrowedToken: "workspace data only" },
  "GET /legal/tos-status": {
    least: "signed in",
    scope: "none",
    narrowedToken: "workspace data only",
  },
  "POST /legal/accept-tos": {
    least: "signed in",
    scope: "none",
    narrowedToken: "workspace data only",
    realRequest: { body: { tosVersion: CURRENT_TOS_VERSION }, gets: 200 },
  },
  "GET /unsplash/search": {
    least: "signed in",
    scope: "none",
    narrowedToken: "workspace data only",
    realRequest: { query: "query=walk" },
  },
  "GET /unsplash/curated": {
    least: "signed in",
    scope: "none",
    narrowedToken: "workspace data only",
  },
  "PUT /users/me/avatar": {
    least: "signed in",
    scope: "attachment:write",
    narrowedToken: "workspace data only",
    realRequest: { body: formWith(fakeCoverPngFile()), gets: 200 },
  },
  "GET /uploads/:purpose/:userId/:filename": {
    least: "signed in",
    scope: "attachment:read",
    narrowedToken: "handler answers 404",
    handlerRule: "a task file opens for anyone who may see its project",
    handlerCases: [
      { who: "outsider", gets: 404 },
      { who: "former workspace member", gets: 404 },
      { who: "workspace member", gets: 404 },
      { who: "project viewer", gets: 200 },
    ],
  },
  "DELETE /uploads/:id": {
    least: "signed in",
    scope: "attachment:write",
    narrowedToken: "handler answers 403",
    handlerRule: "only the uploader deletes an upload",
    handlerCases: [
      { who: "outsider", gets: 403 },
      { who: "workspace admin", gets: 403 },
    ],
  },
  "GET /notifications": {
    least: "signed in",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
  },
  "GET /notifications/unread-count": {
    least: "signed in",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
  },
  "POST /notifications/mark-all-read": {
    least: "signed in",
    scope: "task:write",
    narrowedToken: "handler filters its rows",
    changeShownBy: "GET /notifications/unread-count",
  },
  "PATCH /notifications/:id/read": {
    least: "signed in",
    scope: "task:write",
    narrowedToken: "handler answers 404",
    handlerRule: "only the recipient marks a notification read",
    handlerCases: [
      { who: "outsider", gets: 404 },
      { who: "workspace admin", gets: 404 },
    ],
  },
  "DELETE /notifications/:id": {
    least: "signed in",
    scope: "task:write",
    narrowedToken: "handler answers 404",
    handlerRule: "only the recipient deletes a notification",
    handlerCases: [
      { who: "outsider", gets: 404 },
      { who: "workspace admin", gets: 404 },
    ],
  },
  "GET /invitations/pending": {
    least: "signed in",
    scope: "no token may",
    handlerRule: "people see only invitations sent to their own address",
    handlerCases: [
      { who: "outsider", gets: 200, shows: "walk-invitation" },
      { who: "workspace owner", gets: 200, omits: "walk-invitation" },
    ],
  },
  "POST /invitations/accept": {
    least: "signed in",
    scope: "no token may",
    handlerRule: "only the invited address accepts",
    handlerCases: [
      {
        who: "former workspace member",
        body: { invitationId: "walk-accepted-invitation" },
        gets: 403,
      },
      { who: "outsider", body: { invitationId: "walk-accepted-invitation" }, gets: 200 },
    ],
  },

  "GET /workspaces": {
    least: "signed in",
    scope: "workspace:read",
    narrowedToken: "workspace data only",
    handlerRule: "people see their own workspaces, tokens only the one they are bound to",
    handlerCases: [
      { who: "outsider", gets: 200, omits: HOME },
      { who: "workspace owner", tokenFor: "another workspace", gets: 200, omits: HOME },
      { who: "workspace owner", tokenFor: "everything", gets: 200, omits: OTHER_WORKSPACE },
      { who: "workspace owner", tokenFor: "everything", gets: 200, shows: HOME },
    ],
  },
  "POST /workspaces": {
    least: "signed in",
    scope: "workspace:write",
    narrowedToken: "workspace data only",
    realRequest: { body: { name: "Walk", slug: "walk-made-by-token" }, gets: 201 },
  },
  "GET /workspaces/:workspaceId": {
    least: "workspace member",
    scope: "workspace:read",
    narrowedToken: "workspace data only",
  },
  "PATCH /workspaces/:workspaceId": {
    least: "workspace admin",
    scope: "workspace:write",
    narrowedToken: "workspace data only",
    realRequest: { body: { description: "Walk" }, gets: 200 },
  },
  "DELETE /workspaces/:workspaceId": {
    least: "workspace owner",
    scope: "workspace:write",
    narrowedToken: "handler answers 403",
    realRequest: { target: { workspaceId: DOOMED_WORKSPACE } },
  },
  "GET /workspaces/:workspaceId/freshness": {
    least: "workspace member",
    scope: "workspace:read",
    narrowedToken: "open on purpose",
    openBecause: "one edge cache serves the workspace: times and counts, no names, ids or content",
    countsEveryProject: ["projectCount", "taskCount"],
  },
  "GET /workspaces/:workspaceId/export": {
    least: "workspace admin",
    scope: "workspace:read",
    narrowedToken: "handler answers 403",
  },
  "POST /workspaces/:workspaceId/import": {
    least: "workspace admin",
    scope: "workspace:write",
    narrowedToken: "open on purpose",
    openBecause: "it only adds projects, which the token cannot read back",
    realRequest: { body: formWith(exportWithOneTask()), gets: 200 },
  },
  "GET /workspaces/:workspaceId/members": {
    least: "workspace member",
    scope: "workspace:read",
    narrowedToken: "workspace data only",
  },
  "PATCH /workspaces/:workspaceId/members/:userId": {
    least: "workspace admin",
    scope: "workspace:write",
    narrowedToken: "open on purpose",
    openBecause: "membership is workspace data, though an admin reaches every project",
    realRequest: {
      target: { userId: "walk-promoted-by-token" },
      body: { role: "admin" },
      gets: 200,
    },
    handlerRule: "you must outrank the person, and only the owner grants admin",
    handlerCases: [
      {
        who: "workspace admin",
        target: { userId: "walk-peer-admin" },
        body: { role: "member" },
        gets: 403,
      },
      {
        who: "workspace admin",
        target: { userId: idOf("workspace owner") },
        body: { role: "member" },
        gets: 403,
      },
      {
        who: "workspace admin",
        target: { userId: "walk-plain-member" },
        body: { role: "admin" },
        gets: 403,
      },
      {
        who: "workspace admin",
        target: { userId: "walk-plain-member" },
        body: { role: "member" },
        gets: 200,
      },
      {
        who: "workspace owner",
        target: { userId: "walk-plain-member" },
        body: { role: "admin" },
        gets: 200,
      },
    ],
  },
  "DELETE /workspaces/:workspaceId/members/:userId": {
    least: "workspace admin",
    scope: "workspace:write",
    narrowedToken: "handler answers 403",
    realRequest: { target: { userId: "walk-leaving-by-token" } },
    handlerRule: "you must outrank the person you remove",
    handlerCases: [
      { who: "workspace admin", target: { userId: "walk-peer-admin" }, gets: 403 },
      { who: "workspace admin", target: { userId: idOf("workspace owner") }, gets: 403 },
      { who: "workspace admin", target: { userId: "walk-leaving-member" }, gets: 200 },
      { who: "workspace owner", target: { userId: "walk-peer-admin" }, gets: 200 },
    ],
  },
  "GET /workspaces/:workspaceId/invitations": {
    least: "workspace admin",
    scope: "none",
    narrowedToken: "workspace data only",
  },
  "POST /workspaces/:workspaceId/invitations": {
    least: "workspace admin",
    scope: "invitation:write",
    narrowedToken: "open on purpose",
    openBecause: "membership is workspace data, though an admin reaches every project",
    realRequest: { body: { email: "walk-invited-by-token@example.com", role: "admin" }, gets: 201 },
    handlerRule: "only the owner invites an admin",
    handlerCases: [
      {
        who: "workspace admin",
        body: { email: "walk-new-admin@example.com", role: "admin" },
        gets: 403,
      },
      {
        who: "workspace admin",
        body: { email: "walk-new-member@example.com", role: "member" },
        gets: 201,
      },
      {
        who: "workspace owner",
        body: { email: "walk-new-admin@example.com", role: "admin" },
        gets: 201,
      },
    ],
  },
  "DELETE /workspaces/:workspaceId/invitations/:id": {
    least: "workspace admin",
    scope: "invitation:write",
    narrowedToken: "workspace data only",
    realRequest: { target: { id: "walk-withdrawn-invitation" }, gets: 200 },
  },
  "GET /workspaces/:workspaceId/invitations/:id/link": {
    least: "workspace admin",
    scope: "no token may",
  },
  "GET /workspaces/:workspaceId/api-tokens": {
    least: "workspace member",
    scope: "no token may",
    handlerRule: "members see their own tokens, admins everyone's",
    handlerCases: [
      { who: "workspace member", gets: 200, omits: "walk-owner-token" },
      { who: "workspace member", gets: 200, shows: "walk-member-token" },
      { who: "workspace admin", gets: 200, shows: "walk-owner-token" },
    ],
  },
  "POST /workspaces/:workspaceId/api-tokens": { least: "workspace admin", scope: "no token may" },
  "GET /workspaces/:workspaceId/api-tokens/:tokenId": {
    least: "workspace member",
    scope: "no token may",
    handlerRule: "members open their own tokens, admins everyone's",
    handlerCases: [
      { who: "workspace member", target: { tokenId: "walk-owner-token" }, gets: 404 },
      { who: "workspace member", target: { tokenId: "walk-member-token" }, gets: 200 },
      { who: "workspace admin", target: { tokenId: "walk-owner-token" }, gets: 200 },
    ],
  },
  "POST /workspaces/:workspaceId/api-tokens/:tokenId/rotate": {
    least: "workspace admin",
    scope: "no token may",
    handlerRule: "only a token's holder rotates it",
    handlerCases: [
      { who: "workspace admin", target: { tokenId: "walk-owner-token" }, gets: 403 },
      { who: "workspace admin", target: { tokenId: "walk-admin-token" }, gets: 201 },
    ],
  },
  "DELETE /workspaces/:workspaceId/api-tokens/:tokenId": {
    least: "workspace member",
    scope: "no token may",
    handlerRule: "members revoke their own tokens, admins everyone's",
    handlerCases: [
      { who: "workspace member", target: { tokenId: "walk-owner-token" }, gets: 404 },
      { who: "workspace member", target: { tokenId: "walk-member-token" }, gets: 200 },
      { who: "workspace admin", target: { tokenId: "walk-owner-token" }, gets: 200 },
    ],
  },
  "GET /workspaces/:workspaceId/calendar-feed": {
    least: "workspace member",
    scope: "no token may",
  },
  "POST /workspaces/:workspaceId/calendar-feed": {
    least: "workspace member",
    scope: "no token may",
  },
  "DELETE /workspaces/:workspaceId/calendar-feed": {
    least: "workspace member",
    scope: "no token may",
  },

  "GET /workspaces/:workspaceId/teams": {
    least: "workspace member",
    scope: "team:read",
    narrowedToken: "workspace data only",
  },
  "POST /workspaces/:workspaceId/teams": {
    least: "workspace admin",
    scope: "team:write",
    narrowedToken: "workspace data only",
    realRequest: { body: { name: "Walk" }, gets: 201 },
  },
  "GET /workspaces/:workspaceId/teams/:teamId": {
    least: "workspace member",
    scope: "team:read",
    narrowedToken: "workspace data only",
  },
  "PATCH /workspaces/:workspaceId/teams/:teamId": {
    least: "workspace admin",
    scope: "team:write",
    narrowedToken: "workspace data only",
    realRequest: { body: { name: "Walk" }, gets: 200 },
  },
  "DELETE /workspaces/:workspaceId/teams/:teamId": {
    least: "workspace admin",
    scope: "team:write",
    narrowedToken: "workspace data only",
    realRequest: { target: { teamId: "walk-doomed-team" }, gets: 200 },
  },
  "POST /workspaces/:workspaceId/teams/:teamId/members": {
    least: "workspace admin",
    scope: "team:write",
    narrowedToken: "workspace data only",
    realRequest: { body: { userId: idOf("workspace admin") }, gets: 201 },
  },
  "DELETE /workspaces/:workspaceId/teams/:teamId/members/:userId": {
    least: "workspace admin",
    scope: "team:write",
    narrowedToken: "workspace data only",
    realRequest: { target: { userId: idOf("workspace member") }, gets: 200 },
  },

  "GET /workspaces/:workspaceId/webhooks": {
    least: "workspace admin",
    scope: "webhook:read",
    narrowedToken: "handler filters its rows",
  },
  "POST /workspaces/:workspaceId/webhooks": {
    least: "workspace admin",
    scope: "webhook:write",
    narrowedToken: "handler answers 403",
    realRequest: {
      body: { name: "Walk", url: "https://example.com/walk", events: ["task.created"] },
    },
  },
  "GET /workspaces/:workspaceId/webhooks/:webhookId": {
    least: "workspace admin",
    scope: "webhook:read",
    narrowedToken: "handler answers 403",
  },
  "PATCH /workspaces/:workspaceId/webhooks/:webhookId": {
    least: "workspace admin",
    scope: "webhook:write",
    narrowedToken: "handler answers 403",
  },
  "DELETE /workspaces/:workspaceId/webhooks/:webhookId": {
    least: "workspace admin",
    scope: "webhook:write",
    narrowedToken: "handler answers 403",
    realRequest: { target: { webhookId: "walk-doomed-webhook" } },
  },
  "POST /workspaces/:workspaceId/webhooks/:webhookId/test": {
    least: "workspace admin",
    scope: "webhook:write",
    narrowedToken: "handler answers 403",
  },

  "GET /workspaces/:workspaceId/projects": {
    least: "workspace member",
    scope: "project:read",
    narrowedToken: "handler filters its rows",
  },
  "POST /workspaces/:workspaceId/projects": {
    least: "workspace member",
    scope: "project:write",
    narrowedToken: "open on purpose",
    openBecause: "it only adds a project, which the token cannot read back",
    realRequest: { body: { name: "Walk" }, gets: 201 },
    leastWhenOnlyAdminsCreateProjects: "workspace admin",
  },
  "GET /workspaces/:workspaceId/labels": {
    least: "workspace member",
    scope: "label:read",
    narrowedToken: "handler filters its rows",
  },
  "GET /workspaces/:workspaceId/task-groups": {
    least: "workspace member",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
    realRequest: { query: `projectIds=${HIDDEN},${OTHER_PROJECT}` },
  },
  "GET /workspaces/:workspaceId/dashboard": {
    least: "workspace member",
    scope: ["project:read", "task:read"],
    narrowedToken: "handler filters its rows",
  },
  "GET /workspaces/:workspaceId/dashboard/my-tasks": {
    least: "workspace member",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
  },
  "GET /workspaces/:workspaceId/dashboard/upcoming": {
    least: "workspace member",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
  },
  "GET /workspaces/:workspaceId/activity": {
    least: "workspace member",
    scope: "task:read",
    narrowedToken: "handler filters its rows",
  },
  "GET /workspaces/:workspaceId/search": {
    least: "workspace member",
    scope: ["project:read", "task:read"],
    narrowedToken: "handler filters its rows",
    realRequest: { query: "q=walk" },
  },

  "GET /projects/:projectId": { least: "project viewer", scope: "project:read" },
  "PATCH /projects/:projectId": { least: "project admin", scope: "project:write" },
  "DELETE /projects/:projectId": { least: "project admin", scope: "project:delete" },
  "GET /projects/:projectId/freshness": { least: "project viewer", scope: "project:read" },
  "GET /projects/:projectId/export/csv": { least: "project viewer", scope: "project:read" },
  "GET /projects/:projectId/dashboard": {
    least: "project viewer",
    scope: ["project:read", "task:read"],
  },
  "GET /projects/:projectId/activity": { least: "project viewer", scope: "task:read" },
  "PATCH /projects/:projectId/reorder": { least: "project viewer", scope: "project:write" },
  "POST /projects/:projectId/duplicate": {
    least: "project admin",
    scope: "project:write",
    leastWhenOnlyAdminsCreateProjects: "workspace admin",
  },
  "PUT /projects/:projectId/cover": { least: "project admin", scope: "project:write" },
  "PUT /projects/:projectId/cover/unsplash": { least: "project admin", scope: "project:write" },
  "DELETE /projects/:projectId/cover": { least: "project admin", scope: "project:delete" },
  "GET /projects/:projectId/members": { least: "project viewer", scope: "project:read" },
  "POST /projects/:projectId/members": { least: "project admin", scope: "project:write" },
  "PATCH /projects/:projectId/members/:userId": {
    least: "project admin",
    scope: "project:write",
    handlerRule: "nobody changes their own project role",
    handlerCases: [
      {
        who: "project admin",
        target: { userId: idOf("project admin") },
        body: { role: "viewer" },
        gets: 403,
      },
      {
        who: "project admin",
        target: { userId: "walk-plain-member" },
        body: { role: "viewer" },
        gets: 200,
      },
    ],
  },
  "DELETE /projects/:projectId/members/:userId": {
    least: "project admin",
    scope: "project:delete",
  },
  "GET /projects/:projectId/labels": { least: "project viewer", scope: "label:read" },
  "POST /projects/:projectId/labels": { least: "project member", scope: "label:write" },
  "PATCH /projects/:projectId/labels/:labelId": { least: "project member", scope: "label:write" },
  "DELETE /projects/:projectId/labels/:labelId": { least: "project admin", scope: "label:write" },
  "GET /projects/:projectId/webhooks": { least: "project admin", scope: "webhook:read" },
  "POST /projects/:projectId/webhooks": { least: "project admin", scope: "webhook:write" },
  "GET /projects/:projectId/webhooks/:webhookId": {
    least: "project admin",
    scope: "webhook:read",
  },
  "PATCH /projects/:projectId/webhooks/:webhookId": {
    least: "project admin",
    scope: "webhook:write",
  },
  "DELETE /projects/:projectId/webhooks/:webhookId": {
    least: "project admin",
    scope: "webhook:write",
  },
  "POST /projects/:projectId/webhooks/:webhookId/test": {
    least: "project admin",
    scope: "webhook:write",
  },
  "GET /projects/:projectId/views": {
    least: "project viewer",
    scope: "project:read",
    handlerRule: "people see only their own saved views",
    handlerCases: [
      { who: "workspace owner", gets: 200, omits: "walk-viewer-view" },
      { who: "project viewer", gets: 200, shows: "walk-viewer-view" },
    ],
  },
  "POST /projects/:projectId/views": { least: "project viewer", scope: "project:write" },
  "PATCH /projects/:projectId/views/:viewId": {
    least: "project viewer",
    scope: "project:write",
    handlerRule: "only its creator changes a saved view",
    handlerCases: [
      { who: "workspace owner", body: { state: STATE }, gets: 404 },
      { who: "project viewer", body: { state: STATE }, gets: 200 },
    ],
  },
  "DELETE /projects/:projectId/views/:viewId": {
    least: "project viewer",
    scope: "project:delete",
    handlerRule: "only its creator deletes a saved view",
    handlerCases: [
      { who: "workspace owner", gets: 404 },
      { who: "project viewer", gets: 200 },
    ],
  },

  "GET /projects/:projectId/task-groups": { least: "project viewer", scope: "task:read" },
  "POST /projects/:projectId/task-groups": { least: "project member", scope: "task:write" },
  "PATCH /task-groups/:taskGroupId": { least: "project member", scope: "task:write" },
  "PATCH /task-groups/:taskGroupId/reorder": { least: "project member", scope: "task:write" },
  "DELETE /task-groups/:taskGroupId": { least: "project admin", scope: "task:delete" },

  "GET /projects/:projectId/tasks": { least: "project viewer", scope: "task:read" },
  "POST /projects/:projectId/tasks": { least: "project member", scope: "task:write" },
  "POST /projects/:projectId/tasks/import": { least: "project member", scope: "task:write" },
  "GET /tasks/:taskId": { least: "project viewer", scope: "task:read" },
  "PATCH /tasks/:taskId": { least: "project member", scope: "task:write" },
  "DELETE /tasks/:taskId": { least: "project member", scope: "task:delete" },
  "PATCH /tasks/:taskId/move": { least: "project member", scope: "task:write" },
  "POST /tasks/:taskId/duplicate": { least: "project member", scope: "task:write" },
  "POST /tasks/:taskId/complete": { least: "project member", scope: "task:write" },
  "POST /tasks/:taskId/uncomplete": { least: "project member", scope: "task:write" },
  "GET /tasks/:taskId/activity": { least: "project viewer", scope: "task:read" },
  "PUT /tasks/:taskId/cover": { least: "project member", scope: "task:write" },
  "PUT /tasks/:taskId/cover/unsplash": { least: "project member", scope: "task:write" },
  "DELETE /tasks/:taskId/cover": { least: "project member", scope: "task:delete" },
  "POST /tasks/:taskId/subtasks": { least: "project member", scope: "task:write" },
  "PATCH /subtasks/:subtaskId": { least: "project member", scope: "task:write" },
  "DELETE /subtasks/:subtaskId": { least: "project member", scope: "task:delete" },
  "POST /tasks/:taskId/labels": { least: "project member", scope: "label:write" },
  "DELETE /tasks/:taskId/labels/:labelId": { least: "project member", scope: "label:write" },
  "GET /tasks/:taskId/comments": { least: "project viewer", scope: "task:read" },
  "POST /tasks/:taskId/comments": { least: "project member", scope: "task:write" },
  "PATCH /comments/:commentId": {
    least: "project viewer",
    scope: "task:write",
    handlerRule: "only its author edits a comment",
    handlerCases: [
      { who: "workspace owner", body: { body: "Edited" }, gets: 403 },
      { who: "project admin", body: { body: "Edited" }, gets: 403 },
      { who: "project viewer", body: { body: "Edited" }, gets: 200 },
    ],
  },
  "DELETE /comments/:commentId": {
    least: "project viewer",
    scope: "task:delete",
    handlerRule: "its author or a project admin deletes a comment",
    handlerCases: [
      { who: "project member", target: { commentId: "walk-comment-to-moderate" }, gets: 403 },
      { who: "project admin", target: { commentId: "walk-comment-to-moderate" }, gets: 200 },
      { who: "project viewer", target: { commentId: "walk-comment-to-retract" }, gets: 200 },
    ],
  },
  "GET /tasks/:taskId/attachments": { least: "project viewer", scope: "attachment:read" },
  "POST /tasks/:taskId/attachments": { least: "project member", scope: "attachment:write" },
  "DELETE /tasks/:taskId/attachments/:attachmentId": {
    least: "project viewer",
    scope: "attachment:write",
    handlerRule: "its uploader or a project member deletes an attachment",
    handlerCases: [
      { who: "project viewer", target: { attachmentId: "walk-owner-file" }, gets: 403 },
      { who: "project viewer", target: { attachmentId: "walk-viewer-file" }, gets: 200 },
      { who: "project member", target: { attachmentId: "walk-owner-file" }, gets: 200 },
    ],
  },
};

const PARAMS: Record<string, string> = {
  workspaceId: HOME,
  projectId: HIDDEN,
  taskGroupId: `${HIDDEN}-group`,
  taskId: `${HIDDEN}-task`,
  subtaskId: `${HIDDEN}-subtask`,
  commentId: `${HIDDEN}-comment`,
  labelId: `${HIDDEN}-label`,
  webhookId: `${HIDDEN}-webhook`,
  attachmentId: "walk-attachment",
  teamId: "walk-team",
  viewId: "walk-viewer-view",
  tokenId: "walk-owner-token",
  userId: idOf("workspace owner"),
  purpose: "task-attachment",
  filename: "walk-attachment.png",
  token: "walk-credential",
};

const ID_BY_COLLECTION: Record<string, string> = {
  notifications: `${HIDDEN}-notification`,
  uploads: "walk-attachment",
  invitations: "walk-invitation",
};

const PEOPLE = Object.fromEntries(
  PEOPLE_BY_RISING_ACCESS.map((person) => [person, makeTestUser(idOf(person), person)])
) as Record<Person, ReturnType<typeof makeTestUser>>;

let d1: D1Database;
let storage: R2Bucket;
let dispose: () => Promise<void>;

async function seedCast(workspaceId: string, projectId: string) {
  await seedWorkspace(d1, idOf("workspace owner"), { id: workspaceId, slug: workspaceId });
  await seedProject(d1, workspaceId, { id: projectId, name: projectId });
  await seedWorkspaceMember(d1, workspaceId, idOf("workspace admin"), "admin");
  await seedWorkspaceMember(d1, workspaceId, idOf("workspace member"));
  for (const role of ["viewer", "member", "admin"] as const) {
    await seedWorkspaceMember(d1, workspaceId, idOf(`project ${role}`));
    await seedProjectMember(d1, projectId, idOf(`project ${role}`), role);
  }
  await seedProjectMember(d1, projectId, idOf("former workspace member"), "admin");
}

async function seedFile(id: string, uploaderId: string) {
  const now = Math.floor(Date.now() / 1000);
  const key = `task-attachment/${uploaderId}/${id}.png`;
  await storage.put(key, "bytes");
  await d1.batch([
    d1
      .prepare(
        "INSERT INTO upload (id, userId, key, filename, mimeType, size, purpose, createdAt) VALUES (?, ?, ?, ?, 'image/png', 5, 'task-attachment', ?)"
      )
      .bind(id, uploaderId, key, `${id}.png`, now),
    d1
      .prepare("INSERT INTO task_attachment (id, taskId, uploadId, createdAt) VALUES (?, ?, ?, ?)")
      .bind(id, PARAMS.taskId, id, now),
  ]);
}

async function seedHiddenProjectRows() {
  const owner = idOf("workspace owner");
  const { taskGroupId, taskId } = PARAMS;
  const now = Math.floor(Date.now() / 1000);

  await seedTaskGroup(d1, HIDDEN, { id: taskGroupId, name: `${HIDDEN} group` });
  await seedTask(d1, HIDDEN, taskGroupId, {
    id: taskId,
    title: `${HIDDEN} task`,
    assigneeId: owner,
    dueDate: new Date(Date.now() - 3 * 86_400_000),
    priority: "high",
    cost: 5,
  });
  await seedTask(d1, HIDDEN, taskGroupId, {
    title: `${HIDDEN} task of someone outside the project`,
    assigneeId: idOf("workspace member"),
    dueDate: new Date(),
  });
  await seedTaskActivity(d1, taskId, owner, { action: "created" });
  await seedLabel(d1, HIDDEN, `${HIDDEN} label`);
  await seedSubtask(d1, taskId, { id: PARAMS.subtaskId });
  for (const id of [PARAMS.commentId, "walk-comment-to-moderate", "walk-comment-to-retract"]) {
    await seedComment(d1, taskId, idOf("project viewer"), { id });
  }
  await seedFile(PARAMS.attachmentId, owner);
  await seedFile("walk-owner-file", owner);
  await seedFile("walk-viewer-file", idOf("project viewer"));
  for (const id of [PARAMS.webhookId, "walk-doomed-webhook"]) {
    await seedWebhook(d1, HOME, { id, name: `${HIDDEN} webhook`, projectId: HIDDEN });
  }
  await d1
    .prepare(
      "INSERT INTO notification (id, userId, type, title, read, projectId, taskId, createdAt) VALUES (?, ?, 'task_assigned', 'Walk', 0, ?, ?, ?)"
    )
    .bind(ID_BY_COLLECTION.notifications, owner, HIDDEN, taskId, now)
    .run();
  await d1
    .prepare(
      "INSERT INTO saved_view (id, projectId, creatorId, name, state, position, createdAt, updatedAt) VALUES (?, ?, ?, 'Walk', ?, 'a0', ?, ?)"
    )
    .bind(PARAMS.viewId, HIDDEN, idOf("project viewer"), JSON.stringify(STATE), now, now)
    .run();
}

async function seedCredentials() {
  const now = Math.floor(Date.now() / 1000);
  for (const [name, person] of [
    ["owner", "workspace owner"],
    ["admin", "workspace admin"],
    ["member", "workspace member"],
  ] as const) {
    await d1.batch([
      d1
        .prepare(
          "INSERT INTO api_token (id, userId, workspaceId, name, tokenHash, tokenPrefix, scopes, projectScope, expiresAt, createdAt) VALUES (?, ?, ?, 'Walk', ?, 'cdn_pat_walk', '[]', 'all', ?, ?)"
        )
        .bind(`walk-${name}-token`, idOf(person), HOME, `walk-hash-${name}`, now + 86_400, now),
      d1
        .prepare(
          "INSERT INTO calendar_feed_token (id, userId, workspaceId, tokenHash, createdAt) VALUES (?, ?, ?, ?, ?)"
        )
        .bind(
          `walk-feed-${name}`,
          idOf(person),
          HOME,
          await hashToken(`${FEED_TOKEN}${name}`, TEST_TOKEN_HASH_PEPPER),
          now
        ),
    ]);
  }
}

beforeAll(async () => {
  vi.stubGlobal("caches", {});
  vi.stubGlobal("fetch", (url: unknown) =>
    Promise.resolve(Response.json(String(url).includes("/search/") ? { results: [] } : []))
  );
  ({ d1, storage, dispose } = await createTestD1WithR2());
  for (const user of Object.values(PEOPLE)) await seedUser(d1, user);

  await seedCast(HOME, HIDDEN);
  await seedProject(d1, HOME, { id: OTHER_PROJECT, name: OTHER_PROJECT });
  await seedCast(RESTRICTED, `${RESTRICTED}-project`);
  await d1
    .prepare("UPDATE workspace SET policy = ? WHERE id = ?")
    .bind(JSON.stringify({ allowMemberProjectCreation: false }), RESTRICTED)
    .run();
  for (const id of [OTHER_WORKSPACE, DOOMED_WORKSPACE]) {
    await seedWorkspace(d1, idOf("workspace owner"), { id, slug: id });
  }

  for (const [id, role] of [
    ["walk-peer-admin", "admin"],
    ["walk-plain-member", "member"],
    ["walk-leaving-member", "member"],
    ["walk-leaving-by-token", "member"],
    ["walk-promoted-by-token", "member"],
  ] as const) {
    await seedUser(d1, makeTestUser(id, id));
    await seedWorkspaceMember(d1, HOME, id, role);
  }
  await seedProjectMember(d1, HIDDEN, "walk-plain-member");

  for (const id of [PARAMS.teamId, "walk-doomed-team"]) await seedTeam(d1, HOME, { id });
  await seedTeamMember(d1, PARAMS.teamId, idOf("workspace member"));
  for (const [id, workspaceId] of [
    ["walk-invitation", HOME],
    ["walk-accepted-invitation", OTHER_WORKSPACE],
  ]) {
    await seedInvitation(d1, workspaceId, {
      id,
      email: PEOPLE.outsider.email,
      invitedBy: idOf("workspace owner"),
    });
  }
  await seedInvitation(d1, HOME, {
    id: "walk-withdrawn-invitation",
    invitedBy: idOf("workspace owner"),
  });
  await seedHiddenProjectRows();
  await seedCredentials();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

function endpointNamed(name: string): Endpoint {
  const [method, path] = name.split(" ") as [string, string];
  return { method, path, name };
}

const endpointsOf = (routes: readonly Route[]): Endpoint[] =>
  [...new Set(routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))].map(
    endpointNamed
  );

const servesEndpoint = (route: Route, { method, path }: Endpoint) =>
  route.path === path && (route.method === "ALL" || route.method === method);

const chainOf = (routes: readonly Route[], endpoint: Endpoint) =>
  routes.filter((route) => servesEndpoint(route, endpoint));

function urlFor(path: string, { target, query }: Request): string {
  const url = path.replace(/:(\w+)/g, (_match, param: string) => {
    const value =
      target?.[param] ??
      (param === "id" ? ID_BY_COLLECTION[/(\w+)\/:id/.exec(path)![1]] : PARAMS[param]);
    if (!value) throw new Error(`route-guards: seed a value for :${param} in ${path}`);
    return value;
  });
  return query ? `${url}?${query}` : url;
}

const HANDLER_REACHED = 299;
const PAST_THE_GUARDS = new Set([HANDLER_REACHED, 400, 429]);

type Caller = {
  person: Person;
  tokenFor?: TokenReach;
  scopes?: readonly string[];
  tokenId?: string;
};
type Answer = { status: number; error?: string; text: string };

function tokenOf(
  { person, tokenFor, scopes = TOKEN_SCOPES, tokenId = crypto.randomUUID() }: Caller,
  workspaceId: string
) {
  if (!tokenFor) return null;
  const token: Partial<ApiToken> = {
    id: tokenId,
    userId: idOf(person),
    workspaceId: tokenFor === "another workspace" ? OTHER_WORKSPACE : workspaceId,
    scopes: JSON.stringify(scopes),
    ...(tokenFor === "another project" && {
      projectScope: "selected",
      projectIds: JSON.stringify([OTHER_PROJECT]),
    }),
  };
  return fakePat(token);
}

async function call(
  routes: readonly Route[],
  endpoint: Endpoint,
  caller: Caller | null,
  { handler, ...request }: Request & { handler: "stubbed" | "real" } = { handler: "stubbed" }
): Promise<Answer> {
  const chain = chainOf(routes, endpoint);
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    caller
      ? fakeAuth(d1, PEOPLE[caller.person], {
          apiToken: tokenOf(caller, request.target?.workspaceId ?? HOME),
          env: {
            STORAGE: storage,
            TOKEN_HASH_PEPPER: TEST_TOKEN_HASH_PEPPER,
            UNSPLASH_ACCESS_KEY: "walk",
          },
        })
      : fakeEnv(d1)
  );
  chain.forEach((route, index) => {
    const isHandler = index === chain.length - 1;
    app.on(
      endpoint.method,
      endpoint.path,
      isHandler && handler === "stubbed"
        ? () => new Response("{}", { status: HANDLER_REACHED })
        : route.handler
    );
  });
  const payload =
    request.body instanceof FormData
      ? { body: request.body }
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.body ?? {}),
        };
  const res = await app.request(urlFor(endpoint.path, request), {
    method: endpoint.method,
    ...(endpoint.method !== "GET" && payload),
  });
  const text = await res.text();
  const isJson = res.headers.get("Content-Type")?.includes("json");
  const { error } = isJson ? (JSON.parse(text) as { error?: string }) : {};
  return { status: res.status, error, text };
}

const describeAnswer = ({ status, error }: Answer) => (error ? `${status} "${error}"` : status);
const isForbidden = ({ status, error }: Answer) => status === 403 && error === "Forbidden";

const isForbiddenByProjectPolicy = ({ status, error }: Answer) =>
  status === 403 &&
  (error === "Forbidden" ||
    error?.startsWith("Only workspace owners and admins can create") === true);

const personFor = (least: RouteAccess["least"]): Person =>
  least === "anyone" || least === "signed in" ? "outsider" : least;

function nearestFirst(least: Person): Person[] {
  const rank = PEOPLE_BY_RISING_ACCESS.indexOf(least);
  const distance = (person: Person) =>
    Math.abs(PEOPLE_BY_RISING_ACCESS.indexOf(person) - rank + 0.25);
  return [...PEOPLE_BY_RISING_ACCESS].sort((a, b) => distance(a) - distance(b));
}

async function* personViolations(
  routes: readonly Route[],
  endpoint: Endpoint,
  least: Person,
  { request, isRefusal }: { request?: Request; isRefusal: (answer: Answer) => boolean } = {
    isRefusal: isForbidden,
  }
) {
  const leastRank = PEOPLE_BY_RISING_ACCESS.indexOf(least);
  const nearest = nearestFirst(least);
  for (const people of [nearest.slice(0, 2), nearest.slice(2)]) {
    const answers = await Promise.all(
      people.map((person) => call(routes, endpoint, { person }, { ...request, handler: "stubbed" }))
    );
    for (const [index, answer] of answers.entries()) {
      const person = people[index];
      const isAllowed = PEOPLE_BY_RISING_ACCESS.indexOf(person) >= leastRank;
      if (isAllowed && !PAST_THE_GUARDS.has(answer.status)) {
        yield `${person} got ${describeAnswer(answer)}, expected to get through`;
      }
      if (!isAllowed && !isRefusal(answer)) {
        yield `${person} got ${describeAnswer(answer)}, expected 403 "Forbidden"`;
      }
    }
  }
}

async function* scopeViolations(
  routes: readonly Route[],
  endpoint: Endpoint,
  scope: "no token may" | "none" | TokenScope | readonly TokenScope[]
) {
  const person = "workspace owner";
  if (scope === "no token may") {
    const answer = await call(routes, endpoint, { person, tokenFor: "everything" });
    if (answer.status !== 403 || !answer.error?.startsWith("API tokens cannot")) {
      yield `a token with every scope got ${describeAnswer(answer)}, expected a refusal`;
    }
    return;
  }

  const demanded: string[] = [];
  let answer: Answer;
  for (;;) {
    answer = await call(routes, endpoint, { person, tokenFor: "everything", scopes: demanded });
    const missing = /^Insufficient scope: requires (\S+)$/.exec(answer.error ?? "")?.[1];
    if (!missing || demanded.includes(missing)) break;
    demanded.push(missing);
  }
  const stated = scope === "none" ? [] : [scope].flat();
  if (demanded.sort().join() !== [...stated].sort().join()) {
    yield `demands [${demanded.join(", ")}] of a token, expected [${stated.join(", ")}]`;
  }
  if (!PAST_THE_GUARDS.has(answer.status)) {
    yield `a token with [${demanded.join(", ")}] got ${describeAnswer(answer)}`;
  }
}

const hasNonZeroNumber = (value: unknown): boolean =>
  typeof value === "object" && value !== null
    ? Object.values(value).some(hasNonZeroNumber)
    : typeof value === "number" && value !== 0;

async function reachesHiddenRows(
  routes: readonly Route[],
  endpoint: Endpoint,
  caller: Caller,
  { realRequest, changeShownBy }: { realRequest?: Request; changeShownBy?: string }
): Promise<boolean> {
  if (!changeShownBy) {
    const answer = await call(routes, endpoint, caller, { ...realRequest, handler: "real" });
    if (answer.status !== 200) {
      throw new Error(`${endpoint.name} got ${describeAnswer(answer)}, expected 200`);
    }
    return answer.text.includes(HIDDEN) || hasNonZeroNumber(JSON.parse(answer.text));
  }
  const look = () =>
    call(
      api.routes,
      endpointNamed(changeShownBy),
      { person: "workspace owner" },
      { handler: "real" }
    );
  const before = await look();
  await call(routes, endpoint, caller, { ...realRequest, handler: "real" });
  const after = await look();
  await d1.prepare("UPDATE notification SET read = 0").run();
  return before.text !== after.text;
}

let hiddenProjectsAdded = 0;

async function addHiddenProjectWithLaterTask() {
  hiddenProjectsAdded += 1;
  const owner = idOf("workspace owner");
  const name = `${HIDDEN} added ${hiddenProjectsAdded}`;
  const laterThanEveryRow = Math.floor(Date.now() / 1000) + hiddenProjectsAdded * 3600;
  const projectId = await seedProject(d1, HOME, { name });
  await seedProjectMember(d1, projectId, owner);
  const groupId = await seedTaskGroup(d1, projectId, { name });
  const taskId = await seedTask(d1, projectId, groupId, { title: name, assigneeId: owner });
  await d1.batch([
    d1.prepare("UPDATE project SET updatedAt = ? WHERE id = ?").bind(laterThanEveryRow, projectId),
    d1.prepare("UPDATE task SET updatedAt = ? WHERE id = ?").bind(laterThanEveryRow, taskId),
  ]);
}

function numberNamed(name: string, json: string): number {
  const found: unknown[] = [];
  JSON.parse(json, (key, value: unknown) => {
    if (key === name) found.push(value);
    return value;
  });
  return found.length === 1 && typeof found[0] === "number" ? found[0] : NaN;
}

async function* openToNarrowedTokenViolations(
  routes: readonly Route[],
  endpoint: Endpoint,
  access: NarrowedTokenRule & { realRequest?: Request & { gets?: number } },
  narrowed: Caller
) {
  const ask = () => call(routes, endpoint, narrowed, { ...access.realRequest, handler: "real" });
  const isRead = endpoint.method === "GET";
  const expected = access.realRequest?.gets ?? (isRead ? 200 : undefined);

  const before = await ask();
  if (before.status !== expected) {
    yield `a token for another project got ${describeAnswer(before)}, expected ${expected ?? "its entry to state a status in realRequest.gets"}`;
    return;
  }
  if (!isRead) return;

  await addHiddenProjectWithLaterTask();
  const after = await ask();

  if (access.narrowedToken !== "open on purpose") {
    if (before.text.includes(HIDDEN) || after.status !== expected || after.text !== before.text) {
      yield "a token for another project got an answer that depends on projects it may not see";
    }
    return;
  }
  if (!access.countsEveryProject?.length) {
    yield "its entry does not say what it counts across every project";
  }
  for (const name of access.countsEveryProject ?? []) {
    const [was, is] = [before, after].map(({ text }) => numberNamed(name, text));
    if (!(is > was)) yield `${name} went from ${was} to ${is} when a hidden project was added`;
  }
}

async function* narrowedTokenViolations(
  routes: readonly Route[],
  endpoint: Endpoint,
  access: Extract<RouteAccess, { narrowedToken: NarrowedToken }>
) {
  const { least, narrowedToken, realRequest } = access;
  const isAccountRoute = least === "signed in";
  const narrowed: Caller = { person: "workspace owner", tokenFor: "another project" };
  const elsewhere: Caller = { person: "workspace owner", tokenFor: "another workspace" };
  const tokens = isAccountRoute ? [narrowed, elsewhere] : [narrowed];

  const guarded = await call(routes, endpoint, narrowed);
  if (!PAST_THE_GUARDS.has(guarded.status)) {
    yield `a token for another project got ${describeAnswer(guarded)} from a guard, expected: ${narrowedToken}`;
    return;
  }

  if (narrowedToken === "handler filters its rows") {
    const strangers: Caller[] = [
      ...tokens,
      ...(isAccountRoute ? [{ person: "outsider" } as const] : []),
      ...(least === "workspace member" ? [{ person: "workspace member" } as const] : []),
    ];
    for (const caller of strangers) {
      if (await reachesHiddenRows(routes, endpoint, caller, access)) {
        const who = caller.tokenFor ? `a token for ${caller.tokenFor}` : caller.person;
        yield `${who} reached rows of a project it may not see`;
      }
    }
    return;
  }

  if (narrowedToken === "workspace data only" || narrowedToken === "open on purpose") {
    yield* openToNarrowedTokenViolations(routes, endpoint, access, narrowed);
    return;
  }

  const expected = narrowedToken === "handler answers 403" ? 403 : 404;
  for (const caller of tokens) {
    const answer = await call(routes, endpoint, caller, { ...realRequest, handler: "real" });
    if (answer.status !== expected) {
      yield `a token for ${caller.tokenFor} got ${describeAnswer(answer)}, expected ${expected}`;
    }
  }
}

async function* accessViolations(routes: readonly Route[], endpoint: Endpoint) {
  const access = ROUTES[endpoint.name];
  if (!access) {
    yield "ROUTES does not say who may call it";
    return;
  }

  const anonymous = await call(routes, endpoint, null);
  if (access.least === "anyone") {
    if (!PAST_THE_GUARDS.has(anonymous.status)) {
      yield `an anonymous caller got ${describeAnswer(anonymous)}, expected to get through`;
    }
    return;
  }
  if (anonymous.status !== 401) {
    yield `an anonymous caller got ${describeAnswer(anonymous)}, expected 401`;
  }
  if (!chainOf(routes, endpoint).some((route) => route.handler.name === "requireAuth")) {
    yield "requireAuth is not mounted";
  }

  yield* scopeViolations(routes, endpoint, access.scope);
  yield* personViolations(routes, endpoint, personFor(access.least));
  if (access.scope === "no token may") return;

  if (access.leastWhenOnlyAdminsCreateProjects) {
    const target = { workspaceId: RESTRICTED, projectId: `${RESTRICTED}-project` };
    const least = access.leastWhenOnlyAdminsCreateProjects;
    const restricted = { request: { target }, isRefusal: isForbiddenByProjectPolicy };
    for await (const violation of personViolations(routes, endpoint, least, restricted)) {
      yield `when only admins create projects, ${violation}`;
    }
  }

  const refusedByGuard: TokenReach[] = [
    ...(access.least === "signed in" ? [] : (["another workspace"] as const)),
    ...("narrowedToken" in access ? [] : (["another project"] as const)),
  ];
  for (const tokenFor of refusedByGuard) {
    const answer = await call(routes, endpoint, { person: "workspace owner", tokenFor });
    if (!isForbidden(answer)) {
      yield `a token for ${tokenFor} got ${describeAnswer(answer)}, expected 403 "Forbidden"`;
    }
  }
  if ("narrowedToken" in access) yield* narrowedTokenViolations(routes, endpoint, access);
}

async function listed(found: AsyncGenerator<string>): Promise<string[]> {
  const all: string[] = [];
  for await (const violation of found) all.push(violation);
  return all;
}

const violations = async (routes: readonly Route[], endpoint: Endpoint) =>
  (await listed(accessViolations(routes, endpoint))).map((found) => `${endpoint.name}: ${found}`);

const isNoticed = async (found: AsyncGenerator<string>) => !(await found.next()).done;

const endpoints = endpointsOf(api.routes);
const entries = Object.entries(ROUTES).map(([name, access]) => ({
  endpoint: endpointNamed(name),
  access,
}));

describe("every registered route demands what ROUTES says", () => {
  it.each(endpoints.map((endpoint) => [endpoint.name, endpoint] as const))(
    "%s",
    async (_name, endpoint) => {
      expect(await violations(api.routes, endpoint)).toEqual([]);
    }
  );

  it("has one entry per route and no entry without a route", () => {
    expect(Object.keys(ROUTES).sort()).toEqual(endpoints.map(({ name }) => name).sort());
  });
});

describe("what the documentation says about access is what ROUTES says", () => {
  const operationOf = ({ method, path }: Endpoint) =>
    apiSpec().paths?.[path.replace(/:(\w+)/g, "{$1}")]?.[method.toLowerCase() as "get"];

  const documented = entries.filter(({ endpoint }) => operationOf(endpoint));

  it.each(documented.map((entry) => [entry.endpoint.name, entry] as const))(
    "%s",
    (_name, { endpoint, access }) => {
      const { description = "", security = [] } = operationOf(endpoint)!;
      const [, stated] = /\*\*Token scopes?:\*\* ([^.,]+)/.exec(description) ?? [];
      const needed = access.least === "anyone" ? "no sign-in" : access.scope;
      const isForTokens = needed !== "no sign-in" && needed !== "no token may";

      expect({
        signIn: security.flatMap((way) => Object.keys(way)),
        scopes: stated?.match(/\w+:\w+/g)?.sort() ?? stated,
      }).toEqual({
        signIn: [
          ...(isForTokens ? ["bearerAuth"] : []),
          ...(needed === "no sign-in" ? [] : ["cookieAuth"]),
        ],
        scopes: isForTokens ? (needed === "none" ? "none" : [needed].flat().sort()) : undefined,
      });
    }
  );
});

describe("rules a handler decides itself", () => {
  const ruled = entries.flatMap(({ endpoint, access }) =>
    access.handlerCases
      ? [[endpoint.name, access.handlerRule, endpoint, access.handlerCases] as const]
      : []
  );

  it.each(ruled)("%s: %s", async (_name, _rule, endpoint, cases) => {
    const seen = [];
    for (const expected of cases) {
      const { who, tokenFor, shows, omits, target, body } = expected;
      const caller = who === "anyone" ? null : { person: who, tokenFor };
      const { status, text } = await call(api.routes, endpoint, caller, {
        target,
        body,
        handler: "real",
      });
      seen.push({
        ...expected,
        gets: status,
        ...(shows && { shows: text.includes(shows) ? shows : `not ${shows}` }),
        ...(omits && { omits: text.includes(omits) ? `not ${omits}` : omits }),
      });
    }
    expect(seen).toEqual(cases);
  });
});

const filtered = entries.flatMap(({ endpoint, access }) =>
  "narrowedToken" in access && access.narrowedToken === "handler filters its rows"
    ? [{ endpoint, access, name: endpoint.name }]
    : []
);

describe("lists that leave out other projects' rows", () => {
  it.each(filtered.map((list) => [list.name, list] as const))(
    "%s includes them for someone who may see them",
    async (_name, { endpoint, access }) => {
      const owner: Caller = { person: "workspace owner", tokenFor: "everything" };
      expect(await reachesHiddenRows(api.routes, endpoint, owner, access)).toBe(true);
    }
  );
});

describe("routes left open to a token for another project on purpose", () => {
  const tokenDocs = fs.readFileSync(
    new URL("../../../docs/api/api-tokens.md", import.meta.url),
    "utf-8"
  );
  const documentedPath = (path: string) => path.replace(/:\w+/g, "{}");
  const documented = tokenDocs.replace(/\{\w+\}/g, "{}");
  const open = entries.filter(
    ({ access }) => "narrowedToken" in access && access.narrowedToken === "open on purpose"
  );

  it.each(open.map(({ endpoint }) => [endpoint.name, endpoint] as const))(
    "%s is named in docs/api/api-tokens.md",
    (_name, { method, path }) => {
      expect(documented).toContain(`\`${method} ${documentedPath(path)}\``);
    }
  );
});

describe("the walk itself", () => {
  const guardsNamed = (guard: string) =>
    endpoints.flatMap((endpoint) =>
      chainOf(api.routes, endpoint)
        .filter((route) => route.handler.name === guard)
        .map((route) => ({ route, endpoint }))
    );

  const ACCESS_GUARDS = new Set([
    "requireAuth",
    "accessGuard",
    "workspaceMemberGuard",
    "workspaceRoleGuard",
    "projectCreationGuard",
    "patLockoutGuard",
    "readScopeGuard",
    "writeScopeGuard",
  ]);

  it("fails when any one guard is removed", async () => {
    const unnoticed: string[] = [];
    const seen = new Set<string>();
    for (const guard of ACCESS_GUARDS) {
      for (const { route, endpoint } of guardsNamed(guard)) {
        const isIdle =
          (guard === "readScopeGuard" && endpoint.method !== "GET") ||
          (guard === "writeScopeGuard" && endpoint.method === "GET");
        if (isIdle) continue;
        seen.add(guard);
        const without = api.routes.filter((r) => r !== route);
        if (!(await isNoticed(accessViolations(without, endpoint))))
          unnoticed.push(`${guard} on ${endpoint.name}`);
      }
    }
    expect(seen).toEqual(ACCESS_GUARDS);
    expect(unnoticed).toEqual([]);
  }, 60_000);
});

describe("routes that refuse a token for another project", () => {
  const refusing = entries.flatMap(({ endpoint, access }) =>
    "narrowedToken" in access && access.narrowedToken.startsWith("handler answers")
      ? [[endpoint.name, endpoint, access.realRequest] as const]
      : []
  );

  it.each(refusing)("%s serves a token for every project", async (_name, endpoint, request) => {
    const owner: Caller = {
      person: "workspace owner",
      tokenFor: "everything",
      tokenId: "walk-owner-token",
    };
    const { status } = await call(api.routes, endpoint, owner, { ...request, handler: "real" });
    expect([200, 201, 204]).toContain(status);
  });
});
