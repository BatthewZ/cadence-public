import { createRoute, OpenAPIHono } from "@hono/zod-openapi";

import { getMeResponseSchema } from "../../../shared/schemas/responses/users";
import type { AppEnv } from "../../env";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import { jsonResponse, registerRoute, tokenOrSession, unauthorized } from "../openapi-helpers";
import { getMe } from "./users.handlers";

const getMeRoute = createRoute({
  method: "get",
  path: "/me",
  tags: ["Users"],
  summary: "Get your own account",
  description: `Returns the account the request is made as. With a token, that is the person who created the token.

**Who:** anyone signed in. **Token scope:** none. Any token may call this, including one limited to some projects.`,
  security: tokenOrSession,
  middleware: [requireAuth],
  responses: {
    200: jsonResponse(getMeResponseSchema, "The caller's account"),
    401: unauthorized,
  },
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, getMeRoute, getMe);

export default app;
