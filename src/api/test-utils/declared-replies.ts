import type { OpenAPIHono } from "@hono/zod-openapi";
import { expect, it } from "vitest";

import type { AppEnv } from "../env";
import type { documentedApi } from "./documented-api";
import { jsonRequest } from "./request-helpers";

type Params = Record<string, string>;
type RequestParts = { params?: Params; query?: string; body?: unknown };
type Asked<Sender extends string> = RequestParts & { as?: Sender };

export type ReplyCase<Sender extends string = "owner"> = [
  reply: string,
  when: string,
  request: () => Asked<Sender> | Promise<Asked<Sender>>,
  body?: object,
];

type DeclaredRepliesOptions<Sender extends string> = {
  routes: OpenAPIHono<AppEnv>;
  send: Record<Sender | "owner", ReturnType<typeof documentedApi>>;
  here?: () => Params;
  cases: ReplyCase<Sender>[];
  limits?: { as: Sender; params?: Params; shared: [replies: string[], limit: number][] };
};

function declaredReplies(routes: OpenAPIHono<AppEnv>): string[] {
  return routes.openAPIRegistry.definitions.flatMap((definition) =>
    definition.type === "route"
      ? Object.keys(definition.route.responses).map(
          (status) => `${definition.route.method.toUpperCase()} ${definition.route.path} ${status}`
        )
      : []
  );
}

export function requestFor(
  reply: string,
  { params = {}, query, body }: RequestParts = {}
): Request {
  const [method, documentedPath] = reply.split(" ");
  const path = documentedPath.replace(/{(.+?)}/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`${reply} needs a value for {${name}}`);
    return params[name];
  });
  const url = query ? `${path}?${query}` : path;
  return body instanceof FormData
    ? new Request(`http://localhost${url}`, { method, body })
    : jsonRequest(method, url, body);
}

const isSuccess = (reply: string) => / 2\d\d$/.test(reply);
const routeOf = (reply: string) => reply.replace(/ \d+$/, "");
const sorted = (replies: string[]) => [...new Set(replies)].sort();

export function itRepliesAsDeclared<Sender extends string>({
  routes,
  send,
  here = () => ({}),
  cases,
  limits,
}: DeclaredRepliesOptions<Sender>): void {
  it("has a success for every route and a request for every rate limit", () => {
    const declared = declaredReplies(routes);
    const succeeds = cases.map(([reply]) => reply).filter(isSuccess);
    expect(sorted(succeeds.map(routeOf))).toEqual(sorted(declared.map(routeOf)));
    expect(sorted(limits?.shared.flatMap(([replies]) => replies) ?? [])).toEqual(
      sorted(declared.filter((reply) => reply.endsWith(" 429")))
    );
  });

  it.each(cases)("%s %s", async (reply, _when, request, body) => {
    const { as = "owner", params, ...rest } = await request();
    const answer = await send[as](requestFor(reply, { params: { ...here(), ...params }, ...rest }));
    expect(answer).toMatchObject({ status: Number(reply.split(" ")[2]), ...(body && { body }) });
  });

  if (!limits) return;
  it.each(limits.shared)("%j after %i requests", async (replies, limit) => {
    const statusOf = async (reply: string) => {
      const body = reply.startsWith("GET") ? undefined : {};
      const request = requestFor(reply, { params: { ...here(), ...limits.params }, body });
      request.headers.set("cf-connecting-ip", "203.0.113.9");
      return (await send[limits.as](request)).status;
    };
    for (let n = 0; n < limit; n++) {
      const reply = replies[n % replies.length];
      expect(await statusOf(reply), `${reply}, request ${n + 1}`).not.toBe(429);
    }
    for (const reply of replies) expect(await statusOf(reply), reply).toBe(429);
  });
}
