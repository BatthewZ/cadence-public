import type { OpenAPIHono, RouteConfig } from "@hono/zod-openapi";
import { Hono, type MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { z } from "zod";

import type { AppEnv } from "../env";
import { strictSchema } from "./strict-schema";

export type DocumentedReply<Body> = { status: number; body: Body; response: Response };

const mediaType = (contentType: string) => contentType.split(";")[0].trim().toLowerCase();

const servedPath = (documentedPath: string) => documentedPath.replaceAll(/\/{(.+?)}/g, "/:$1");

const problems = (issues: readonly z.core.$ZodIssue[], parent: PropertyKey[] = []): string[] =>
  issues.flatMap((issue) => {
    const path = [...parent, ...issue.path];
    return issue.code === "invalid_union" && issue.errors.length > 0
      ? issue.errors.flatMap((arm) => problems(arm, path))
      : [`${path.map(String).join(".") || "body"}: ${issue.message}`];
  });

async function declaredBody(route: RouteConfig, response: Response): Promise<unknown> {
  const reply = `${route.method.toUpperCase()} ${route.path} replied ${response.status}`;
  const declared = route.responses[response.status];
  if (!declared) {
    throw new Error(`${reply}, which it doesn't declare: ${await response.clone().text()}`);
  }
  if (!("content" in declared) || !declared.content) {
    const text = await response.clone().text();
    if (text) throw new Error(`${reply} with a body, but declares no body: ${text}`);
    return undefined;
  }

  const sent = mediaType(response.headers.get("Content-Type") ?? "");
  const match = Object.entries(declared.content).find(([type]) => mediaType(type) === sent);
  if (!match) {
    const types = Object.keys(declared.content).join(", ");
    throw new Error(`${reply} as "${sent}", but declares ${types}`);
  }
  if (sent !== "application/json") return undefined;

  const schema = match[1]?.schema;
  if (!(schema instanceof z.ZodType)) throw new Error(`${reply}, declared without a zod schema`);
  const body = await response.clone().json();
  const { error } = strictSchema(schema).safeParse(body);
  if (error) {
    throw new Error(
      `${reply}, not as declared:\n${problems(error.issues).join("\n")}\n${JSON.stringify(body)}`
    );
  }
  return body;
}

export function documentedApi(routes: OpenAPIHono<AppEnv>, auth: MiddlewareHandler<AppEnv>) {
  const servedBy = new WeakMap<Request, { method: string; path: string }>();
  const noteServingRoute: MiddlewareHandler<AppEnv> = async (c, next) => {
    const served = matchedRoutes(c).find((route) => route.method === c.req.method);
    if (served) servedBy.set(c.req.raw, served);
    await next();
  };
  const app = new Hono<AppEnv>().use("*", noteServingRoute, auth).route("/", routes);
  app.onError((error) => {
    throw error;
  });

  return async <Body = unknown>(
    request: Request,
    options: { env?: object; ctx?: ExecutionContext } = {}
  ): Promise<DocumentedReply<Body>> => {
    const response = await app.request(request, undefined, options.env, options.ctx);
    const { pathname } = new URL(request.url);
    const served = servedBy.get(request);
    if (!served) throw new Error(`No route serves ${request.method} ${pathname}`);

    const { method, path } = served;
    const route = routes.openAPIRegistry.definitions
      .filter((definition) => definition.type === "route")
      .map((definition) => definition.route)
      .find((r) => r.method === method.toLowerCase() && servedPath(r.path) === path);
    if (!route) throw new Error(`${method} ${path} isn't documented`);

    const body = (await declaredBody(route, response)) as Body;
    return { status: response.status, body, response };
  };
}
