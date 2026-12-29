import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import {
  calendarFeedStatusResponseSchema,
  createCalendarFeedResponseSchema,
} from "../../../shared/schemas/responses/calendar";
import { okResponseSchema } from "../../../shared/schemas/responses/fields";
import type { AppEnv } from "../../env";
import { rejectPatAuth, requireWorkspaceMember } from "../../middleware/authorize";
import { noStoreCacheControl } from "../../middleware/cache-control";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  jsonResponse,
  noAuth,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  sessionOnly,
  unauthorized,
} from "../openapi-helpers";
import {
  COMPLETED_RETENTION_MS,
  createCalendarFeed,
  deleteCalendarFeed,
  FEED_TASK_LIMIT,
  getCalendarFeed,
  getCalendarFeedStatus,
} from "./calendar.handlers";

const COMPLETED_RETENTION_DAYS = COMPLETED_RETENTION_MS / (24 * 60 * 60 * 1000);

const feedRateLimit = rateLimit({
  max: 30,
  windowSeconds: 60,
  prefix: "calendar-feed",
  // Not per IP: calendar providers fetch many people's feeds from the same addresses.
  keyFn: (c) => {
    const token = c.req.param("token");
    if (!token) return defaultRateLimitKey(c);
    return `feed:${token.endsWith(".ics") ? token.slice(0, -".ics".length) : token}`;
  },
});

const manageFeedMiddleware = [
  requireAuth,
  rejectPatAuth(),
  requireWorkspaceMember(),
  rateLimit({
    max: 20,
    windowSeconds: 60,
    prefix: "calendar-feed-mgmt",
    keyFn: defaultRateLimitKey,
  }),
  noStoreCacheControl(),
];

const WHO_MANAGES_FEEDS =
  "**Who:** workspace members, each for their own feed, signed in with a session. API tokens are always refused. **Rate limit:** 20 requests per minute, shared by the three feed-management endpoints.";

const forbidden = refusal(
  "The caller isn't a member of the workspace, or used an API token instead of a session"
);

const getCalendarFeedRoute = createRoute({
  method: "get",
  path: "/calendar/feed/{token}",
  tags: ["Calendar Feed"],
  summary: "Read a calendar feed",
  "x-credential-in-path": true,
  description: `The iCalendar feed that Google Calendar, Apple Calendar or Outlook subscribes to. Take the whole URL from the reply that created the feed.

The feed holds the tasks assigned to its owner, in the workspace's projects the owner can see, that have a start or due date and are open or were completed in the last ${COMPLETED_RETENTION_DAYS} days. It stops at ${FEED_TASK_LIMIT} tasks, earliest first.

Each task is an all-day event, from its start date to its due date, or on the one date it has. The event has the task's title, its project's name and a link to the task, but never the task's description. Completed tasks have \`STATUS:COMPLETED\`.

Replies may be cached for five minutes: \`Cache-Control: private, max-age=300\`.

**Who:** anyone with the URL. The token in it is the credential, so keep it secret. It stops working when the feed is revoked or regenerated, or when its owner leaves the workspace. **Rate limit:** 30 requests per minute for each feed.`,
  security: noAuth,
  middleware: [feedRateLimit],
  request: {
    params: z.object({
      token: z.string().openapi({
        param: { name: "token", in: "path" },
        description: "Feed token, starting with `cdn_cal_`. It may end in `.ics`.",
      }),
    }),
  },
  responses: {
    200: {
      description: "The feed, as an iCalendar file (RFC 5545)",
      content: {
        "text/calendar": {
          schema: { type: "string" },
          example: `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:task-550e8400-e29b-41d4-a716-446655440000@cadence
DTSTART;VALUE=DATE:20260620
DTEND;VALUE=DATE:20260621
SUMMARY:Fix login bug
END:VEVENT
END:VCALENDAR`,
        },
      },
    },
    404: refusal("The URL doesn't open a feed. The reply doesn't say why."),
    429: rateLimited,
  },
});

const getCalendarFeedStatusRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/calendar-feed",
  tags: ["Calendar Feed"],
  summary: "Get calendar feed status",
  description: `Tells whether the caller has a feed for this workspace, when it was created and when a calendar last fetched it. The feed's URL is never in this reply. If it is lost, create the feed again.

${WHO_MANAGES_FEEDS}`,
  security: sessionOnly,
  middleware: manageFeedMiddleware,
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(calendarFeedStatusResponseSchema, "The caller's feed in this workspace"),
    401: unauthorized,
    403: forbidden,
    429: rateLimited,
  },
});

const createCalendarFeedRoute = createRoute({
  method: "post",
  path: "/workspaces/{workspaceId}/calendar-feed",
  tags: ["Calendar Feed"],
  summary: "Create or regenerate the calendar feed",
  description: `Creates the caller's feed for this workspace and returns its URL. Each person has one feed per workspace: if there is one already, this replaces it and the old URL stops working at once.

The URL is shown only in this reply. The server keeps just a hash of its token.

${WHO_MANAGES_FEEDS}`,
  security: sessionOnly,
  middleware: manageFeedMiddleware,
  request: { params: pathParams("workspaceId") },
  responses: {
    201: jsonResponse(
      createCalendarFeedResponseSchema,
      "Feed created. `url` can't be retrieved again."
    ),
    401: unauthorized,
    403: forbidden,
    429: rateLimited,
  },
});

const deleteCalendarFeedRoute = createRoute({
  method: "delete",
  path: "/workspaces/{workspaceId}/calendar-feed",
  tags: ["Calendar Feed"],
  summary: "Revoke the calendar feed",
  description: `Deletes the caller's feed for this workspace. Calendars subscribed to its URL get a 404 from then on. The reply is the same if there was no feed.

${WHO_MANAGES_FEEDS}`,
  security: sessionOnly,
  middleware: manageFeedMiddleware,
  request: { params: pathParams("workspaceId") },
  responses: {
    200: jsonResponse(okResponseSchema, "The caller has no feed in this workspace"),
    401: unauthorized,
    403: forbidden,
    429: rateLimited,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, getCalendarFeedRoute, getCalendarFeed);
registerRoute(app, getCalendarFeedStatusRoute, getCalendarFeedStatus);
registerRoute(app, createCalendarFeedRoute, createCalendarFeed);
registerRoute(app, deleteCalendarFeedRoute, deleteCalendarFeed);

export default app;
