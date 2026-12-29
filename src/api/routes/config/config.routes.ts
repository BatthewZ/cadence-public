import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { configResponseSchema } from "../../../shared/schemas/responses/config";
import type { AppEnv } from "../../env";
import { validationHook } from "../../middleware/validate";
import { jsonResponse, noAuth, registerRoute } from "../openapi-helpers";

const getConfigRoute = createRoute({
  method: "get",
  path: "/config",
  tags: ["Config"],
  summary: "Get the server's feature flags",
  description:
    "Says which optional features this server has set up. Needs no sign-in and holds nothing sensitive, so a client can read it before showing the sign-in page.\n\nThe reply carries `Cache-Control: private, max-age=300`: a client may reuse it for five minutes, and shared caches must not store it.\n\n**Who:** anyone.",
  security: noAuth,
  responses: {
    200: jsonResponse(configResponseSchema, "The feature flags"),
  },
});

function getConfig(c: Context<AppEnv>) {
  c.header("Cache-Control", "private, max-age=300");
  return c.json({ features: { unsplash: Boolean(c.env.UNSPLASH_ACCESS_KEY?.trim()) } });
}

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, getConfigRoute, getConfig);

export default app;
