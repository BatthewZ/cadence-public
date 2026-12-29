import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

import { rateLimitedResponseSchema } from "../../../shared/schemas/responses/errors";
import {
  unsplashPhotosResponseSchema,
  unsplashRefusedResponseSchema,
} from "../../../shared/schemas/responses/unsplash";
import { unsplashCuratedQuerySchema, unsplashSearchSchema } from "../../../shared/schemas/unsplash";
import type { AppEnv } from "../../env";
import { rateLimit } from "../../middleware/rate-limit";
import { requireAuth } from "../../middleware/require-auth";
import { validationHook } from "../../middleware/validate";
import {
  jsonResponse,
  refusal,
  registerRoute,
  tokenOrSession,
  unauthorized,
  validationFailed,
} from "../openapi-helpers";
import { unsplashCurated, unsplashSearch } from "./unsplash.handlers";

const PHOTOS_AND_LIMITS =
  "Each photo is in the shape the `cover/unsplash` endpoints of projects and tasks accept. `photoUrl` and `user.profileUrl` carry the attribution parameters Unsplash requires, so link to them unchanged.\n\n**Who:** anyone signed in. **Token scope:** none. Any token may call this.\n\n**Rate limit:** 30 requests a minute from one IP address, search and curated together.";

const page = { description: "Page number" };
const perPage = { description: "Photos per page" };

const sharedUnsplashLimit = rateLimit({
  max: 30,
  windowSeconds: 60,
  prefix: "unsplash-search",
});

const responses = {
  200: jsonResponse(unsplashPhotosResponseSchema, "One page of photos"),
  400: validationFailed,
  401: unauthorized,
  429: jsonResponse(
    z.union([rateLimitedResponseSchema, unsplashRefusedResponseSchema]),
    "Over this endpoint's rate limit (`retryAfter` and a Retry-After header say how long to wait), or Unsplash's own limit is used up (`upstreamStatus` is 429)"
  ),
  502: jsonResponse(unsplashRefusedResponseSchema, "Unsplash failed or couldn't be reached"),
  503: refusal("This server has no Unsplash key. `GET /config` says so in advance."),
};

const searchPhotosRoute = createRoute({
  method: "get",
  path: "/unsplash/search",
  tags: ["Unsplash"],
  summary: "Search Unsplash photos",
  description: `Searches Unsplash for cover photos.\n\n${PHOTOS_AND_LIMITS}`,
  security: tokenOrSession,
  middleware: [requireAuth, sharedUnsplashLimit],
  request: {
    query: unsplashSearchSchema.extend({
      query: unsplashSearchSchema.shape.query.openapi({ description: "What to look for" }),
      page: unsplashSearchSchema.shape.page.openapi(page),
      perPage: unsplashSearchSchema.shape.perPage.openapi(perPage),
      orientation: unsplashSearchSchema.shape.orientation.openapi({
        description: "Only photos of this shape. Leave it out for all shapes.",
      }),
    }),
  },
  responses,
});

const curatedPhotosRoute = createRoute({
  method: "get",
  path: "/unsplash/curated",
  tags: ["Unsplash"],
  summary: "List the latest Unsplash photos",
  description: `Returns Unsplash's latest photos, for showing before anyone has searched. Unsplash gives no total for this list, so \`totalPages\` is always 50 and \`total\` is 50 times \`perPage\`.\n\n${PHOTOS_AND_LIMITS}`,
  security: tokenOrSession,
  middleware: [requireAuth, sharedUnsplashLimit],
  request: {
    query: unsplashCuratedQuerySchema.extend({
      page: unsplashCuratedQuerySchema.shape.page.openapi(page),
      perPage: unsplashCuratedQuerySchema.shape.perPage.openapi(perPage),
    }),
  },
  responses,
});

const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

registerRoute(app, searchPhotosRoute, unsplashSearch);
registerRoute(app, curatedPhotosRoute, unsplashCurated);

export default app;
