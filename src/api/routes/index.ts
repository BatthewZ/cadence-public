import { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../env";
import authRoutes from "./auth/auth.routes";
import calendarRoutes from "./calendar/calendar.routes";
import configRoutes from "./config/config.routes";
import dashboardRoutes from "./dashboard/dashboard.routes";
import { API_INTRODUCTION } from "./introduction";
import invitationRoutes from "./invitations/invitations.routes";
import legalRoutes from "./legal/legal.routes";
import notificationRoutes from "./notifications/notifications.routes";
import { tokenOrSession } from "./openapi-helpers";
import projectRoutes from "./projects/projects.routes";
import searchRoutes from "./search/search.routes";
import taskGroupRoutes from "./task-groups/task-groups.routes";
import taskRoutes from "./tasks/tasks.routes";
import teamRoutes from "./teams/teams.routes";
import unsplashRoutes from "./unsplash/unsplash.routes";
import uploadRoutes from "./uploads/uploads.routes";
import userRoutes from "./users/users.routes";
import webhookRoutes from "./webhooks/webhooks.routes";
import workspaceRoutes from "./workspaces/workspaces.routes";

const app = new OpenAPIHono<AppEnv>();

app.route("/", authRoutes);
app.route("/", userRoutes);
app.route("/", uploadRoutes);
app.route("/", workspaceRoutes);
app.route("/", projectRoutes);
app.route("/", teamRoutes);
app.route("/", invitationRoutes);
app.route("/", notificationRoutes);
app.route("/", taskGroupRoutes);
app.route("/", taskRoutes);
app.route("/", dashboardRoutes);
app.route("/", searchRoutes);
app.route("/", webhookRoutes);
app.route("/", legalRoutes);
app.route("/", configRoutes);
app.route("/", unsplashRoutes);
app.route("/", calendarRoutes);

app.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "cdn_pat_...",
  description:
    "Personal Access Token. Mint at POST /api/workspaces/:workspaceId/api-tokens. Required scopes are documented per endpoint.",
});
app.openAPIRegistry.registerComponent("securitySchemes", "cookieAuth", {
  type: "apiKey",
  in: "cookie",
  name: "better-auth.session_token",
  description: "Browser session cookie set by /api/auth/* sign-in flows.",
});

const AREAS = [
  {
    name: "Workspaces",
    description:
      "A workspace holds projects, members and settings. Everyone in it is an `owner`, `admin` or `member`. Owners and admins can open every project in it.",
  },
  {
    name: "Workspace Members",
    description: "Who is in a workspace, and with which role. People join by invitation.",
  },
  {
    name: "Invitations",
    description:
      "Ways into a workspace for one email address each. An invitation lasts seven days and is accepted by the person who owns the address.",
  },
  {
    name: "Teams",
    description:
      "Named lists of workspace members. The app has no screen for them, so they exist only in the API.",
  },
  {
    name: "Projects",
    description:
      "A project holds task groups, tasks and labels. People added to it are its `admin`, `member` or `viewer`. A viewer reads. Each endpoint says who else may use it.",
  },
  {
    name: "Project Members",
    description: "Who was added to a project, and with which role.",
  },
  {
    name: "Task Groups",
    description:
      "The columns of a project's board. A task that enters a completion group is completed, and one that leaves it is reopened.",
  },
  { name: "Tasks", description: "The work in a project. Each task is in one task group." },
  { name: "Subtasks", description: "A task's checklist." },
  { name: "Comments", description: "The conversation on a task. Text is Markdown." },
  {
    name: "Attachments",
    description: "Files on a task.",
  },
  {
    name: "Labels",
    description: "Each project has its own labels to put on its tasks.",
  },
  {
    name: "Saved Views",
    description:
      "A person's own bookmarks of a project's board: the open tab, filters and grouping. They follow the `project` scopes, and saving one isn't a change that freshness reports.",
  },
  {
    name: "Dashboard",
    description: "Totals and task lists over a project or a whole workspace.",
  },
  { name: "Activity", description: "What was changed on tasks, when and by whom." },
  { name: "Search", description: "Finding projects and tasks by their text." },
  {
    name: "Notifications",
    description:
      "A person's own notifications, from every workspace. They follow the `task` scopes, because they quote tasks and comments.",
  },
  {
    name: "Webhooks",
    description:
      "A webhook sends events to a URL as they happen. One can cover a whole workspace or a single project. Each delivery is a `WebhookPayloadEnvelope`.",
  },
  {
    name: "Calendar Feed",
    description:
      "An address that calendar apps subscribe to, with the dates of the tasks assigned to one person in one workspace.",
  },
  {
    name: "Uploads",
    description: "Stored files: avatars, covers and attachments.",
  },
  {
    name: "Unsplash",
    description:
      "Photos for covers. These endpoints pass requests on to Unsplash, so that a client needs no key of its own.",
  },
  {
    name: "API Tokens",
    description: "Credentials for scripts and integrations.",
  },
  { name: "Users", description: "The account a request is made as." },
  { name: "Legal", description: "Accepting the Terms of Service." },
  { name: "Config", description: "What this server has set up." },
];

export function apiSpec() {
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Cadence API",
      version: "1.0.0",
      description: API_INTRODUCTION,
    },
    servers: [{ url: "/api", description: "Relative API base" }],
    security: tokenOrSession,
    tags: AREAS,
  });
}

const TAKES_A_CREDENTIAL = "x-credential-in-path";

app.get("/openapi.json", (c) => {
  const { paths = {}, ...spec } = apiSpec();
  const safeToTry = Object.entries(paths).filter(
    ([, operations]) =>
      !Object.values(operations).some((operation: object) => TAKES_A_CREDENTIAL in operation)
  );
  return c.json({ ...spec, paths: Object.fromEntries(safeToTry) });
});

export default app;
