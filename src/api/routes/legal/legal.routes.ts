import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { acceptTosSchema } from "../../../shared/schemas/legal";
import {
  acceptTosResponseSchema,
  tosStatusResponseSchema,
} from "../../../shared/schemas/responses/legal";
import type { AppEnv } from "../../env";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  badRequest,
  jsonBody,
  jsonResponse,
  registerRoute,
  tokenOrSession,
  unauthorized,
} from "../openapi-helpers";
import { acceptTos, getTosStatus } from "./legal.handlers";

const WHO =
  "**Who:** anyone signed in, for themselves. **Token scope:** none. Any token may call this, including one limited to some projects.";

const getTosStatusRoute = createRoute({
  method: "get",
  path: "/legal/tos-status",
  tags: ["Legal"],
  summary: "Check your Terms of Service status",
  description: `Tells whether the caller has accepted the current version of the Terms of Service.

${WHO}`,
  security: tokenOrSession,
  middleware: [requireAuth],
  responses: {
    200: jsonResponse(tosStatusResponseSchema, "The current version, and whether it is accepted"),
    401: unauthorized,
  },
});

const acceptTosRoute = createRoute({
  method: "post",
  path: "/legal/accept-tos",
  tags: ["Legal"],
  summary: "Accept the Terms of Service",
  description: `Records that the caller accepts the current version of the Terms of Service. \`tosVersion\` must be the \`currentVersion\` from \`GET /legal/tos-status\`. Accepting a version again changes nothing and succeeds.

${WHO}`,
  security: tokenOrSession,
  middleware: [requireAuth],
  request: { body: jsonBody(acceptTosSchema) },
  responses: {
    200: jsonResponse(acceptTosResponseSchema, "The current version is accepted"),
    400: badRequest("`tosVersion` is missing, or isn't the current version"),
    401: unauthorized,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, getTosStatusRoute, getTosStatus);
registerRoute(app, acceptTosRoute, acceptTos);

export default app;
