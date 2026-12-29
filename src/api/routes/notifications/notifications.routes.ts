import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { listNotificationsQuerySchema } from "../../../shared/schemas/notification";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import {
  listNotificationsResponseSchema,
  unreadCountResponseSchema,
} from "../../../shared/schemas/responses/notifications";
import type { AppEnv } from "../../env";
import {
  requireReadScopeForResource,
  requireWriteScopeForResource,
} from "../../middleware/authorize";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  idParam,
  jsonResponse,
  pathParams,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import {
  deleteNotification,
  getUnreadCount,
  listNotifications,
  markAllAsRead,
  markAsRead,
} from "./notifications.handlers";

const WHAT_A_TOKEN_SEES =
  "A token sees a notification about a project when that project is in the token's workspace and among its selected projects, one about a workspace (an invitation) when it is the token's own workspace, and any that is about neither. A signed-in person sees all of theirs.";

const missingReadScope = refusal("The token lacks the `task:read` scope");
const missingWriteScope = refusal("The token lacks the `task:write` scope");
const notificationNotFound = refusal(
  "No such notification, or it is someone else's, or the token can't see it. The reply doesn't say which."
);

const notificationId = pathParams().extend(idParam("Notification ID"));

const { shape: listQuery } = listNotificationsQuerySchema;

const listNotificationsRoute = createRoute({
  method: "get",
  path: "/notifications",
  tags: ["Notifications"],
  summary: "List your notifications",
  description: `Returns the caller's own notifications, newest first.\n\n${WHAT_A_TOKEN_SEES}\n\n**Who:** anyone signed in, for their own notifications. **Token scope:** \`task:read\`, because titles and bodies quote tasks and comments. There is no \`notification\` scope.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: {
    query: listNotificationsQuerySchema.extend({
      unreadOnly: listQuery.unreadOnly.openapi({
        description: "`true` returns only unread notifications. Defaults to `false`.",
      }),
      limit: listQuery.limit.openapi({
        type: "integer",
        minimum: 1,
        maximum: 100,
        default: 30,
        description: "Notifications per page",
      }),
      cursor: listQuery.cursor.openapi({
        description:
          "`nextCursor` from the previous page. A bare ISO timestamp also works and returns notifications older than it. An unreadable cursor is ignored, which returns the first page.",
      }),
    }),
  },
  responses: {
    200: jsonResponse(listNotificationsResponseSchema, "One page of notifications"),
    400: validationFailed,
    401: unauthorized,
    403: missingReadScope,
  },
});

const getUnreadCountRoute = createRoute({
  method: "get",
  path: "/notifications/unread-count",
  tags: ["Notifications"],
  summary: "Count your unread notifications",
  description: `Counts the unread notifications that \`GET /notifications\` would list for the same caller.\n\n${WHAT_A_TOKEN_SEES}\n\n**Who:** anyone signed in, for their own notifications. **Token scope:** \`task:read\`.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  responses: {
    200: jsonResponse(unreadCountResponseSchema, "The number of unread notifications"),
    401: unauthorized,
    403: missingReadScope,
  },
});

const markAsReadRoute = createRoute({
  method: "patch",
  path: "/notifications/{id}/read",
  tags: ["Notifications"],
  summary: "Mark a notification read",
  description: `Marks one of the caller's own notifications read and sets its \`readAt\` to now, even if it was read before.\n\n${WHAT_A_TOKEN_SEES}\n\n**Who:** anyone signed in, for their own notifications. **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: { params: notificationId },
  responses: {
    200: jsonResponse(okResponseSchema, "Notification marked read"),
    401: unauthorized,
    403: missingWriteScope,
    404: notificationNotFound,
  },
});

const markAllAsReadRoute = createRoute({
  method: "post",
  path: "/notifications/mark-all-read",
  tags: ["Notifications"],
  summary: "Mark all your notifications read",
  description: `Marks every unread notification the caller can see as read. With a token, notifications it can't see stay unread. Succeeds when there is nothing to mark.\n\n${WHAT_A_TOKEN_SEES}\n\n**Who:** anyone signed in, for their own notifications. **Token scope:** \`task:write\`.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  responses: {
    200: jsonResponse(okResponseSchema, "Notifications marked read"),
    401: unauthorized,
    403: missingWriteScope,
  },
});

const deleteNotificationRoute = createRoute({
  method: "delete",
  path: "/notifications/{id}",
  tags: ["Notifications"],
  summary: "Delete a notification",
  description: `Permanently deletes one of the caller's own notifications. The task or project it is about is untouched.\n\n${WHAT_A_TOKEN_SEES}\n\n**Who:** anyone signed in, for their own notifications. **Token scope:** \`task:write\`. \`task:delete\` is not needed.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: { params: notificationId },
  responses: {
    200: jsonResponse(okResponseSchema, "Notification deleted"),
    401: unauthorized,
    403: missingWriteScope,
    404: notificationNotFound,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

const taskReadScope = requireReadScopeForResource("task");
const taskWriteScope = requireWriteScopeForResource({ resource: "task" });

app.use("/notifications", taskReadScope, taskWriteScope);
app.use("/notifications/unread-count", taskReadScope, taskWriteScope);
app.use("/notifications/mark-all-read", taskReadScope, taskWriteScope);
app.use("/notifications/:id", taskReadScope, taskWriteScope);
app.use("/notifications/:id/read", taskReadScope, taskWriteScope);

registerRoute(app, listNotificationsRoute, listNotifications);
registerRoute(app, getUnreadCountRoute, getUnreadCount);
registerRoute(app, markAsReadRoute, markAsRead);
registerRoute(app, markAllAsReadRoute, markAllAsRead);
registerRoute(app, deleteNotificationRoute, deleteNotification);

export default app;
