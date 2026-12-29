import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { searchResponseSchema } from "../../../shared/schemas/responses/search";
import { searchQuerySchema } from "../../../shared/schemas/search";
import type { AppEnv } from "../../env";
import { requireReadScopeForResource, requireWorkspaceMember } from "../../middleware/authorize";
import { defaultRateLimitKey, rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  jsonResponse,
  pathParams,
  rateLimited,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import { workspaceSearch } from "./search.handlers";

const searchRoute = createRoute({
  method: "get",
  path: "/workspaces/{workspaceId}/search",
  tags: ["Search"],
  summary: "Search projects and tasks",
  description:
    "Finds projects by name or description, and tasks by title or description. The term may appear anywhere in the text and upper and lower case match for the letters A to Z. `%`, `_` and `\\` are ordinary characters. The most recently changed matches come first. Archived projects and completed tasks are included.\n\n**Who:** any workspace member. Owners and admins search every project; other members search the projects they were added to. A token limited to selected projects searches only those.\n\n**Token scopes:** `task:read` and `project:read`, because the reply holds both.\n\n**Rate limit:** 60 requests a minute for each token or signed-in person.",
  security: tokenOrSession,
  middleware: [
    requireAuth,
    requireWorkspaceMember(),
    rateLimit({ max: 60, windowSeconds: 60, prefix: "search", keyFn: defaultRateLimitKey }),
  ],
  request: {
    params: pathParams("workspaceId"),
    query: searchQuerySchema.extend({
      q: searchQuerySchema.shape.q.openapi({ description: "What to look for" }),
      limit: searchQuerySchema.shape.limit.openapi({
        description:
          "The most projects, and separately the most tasks, to return. 20 can return 20 of each.",
      }),
    }),
  },
  responses: {
    200: jsonResponse(searchResponseSchema, "The matching projects and tasks"),
    400: validationFailed,
    401: unauthorized,
    403: refusal(
      "Not a member of this workspace, or the token belongs to another workspace or lacks a scope"
    ),
    429: rateLimited,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

app.use(
  "/workspaces/:workspaceId/search",
  requireReadScopeForResource("task"),
  requireReadScopeForResource("project")
);

registerRoute(app, searchRoute, workspaceSearch);

export default app;
