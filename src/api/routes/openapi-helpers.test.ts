import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from "vitest";

import type { AppEnv } from "../env";
import { errorResponse } from "../lib/error-response";
import { validationHook } from "../middleware/validate";
import {
  createTestD1,
  documentedApi,
  fakeAuth,
  jsonRequest,
  seedLabel,
  seedProject,
  seedUser,
  seedWorkspace,
  TEST_USER,
  TEST_USER_2,
} from "../test-utils";
import api from "./index";
import {
  badRequest,
  idParam,
  jsonBody,
  jsonResponse,
  noAuth,
  pathParams,
  refusal,
  registerRoute,
} from "./openapi-helpers";

const kiteSchema = z.object({
  id: z.string(),
  mood: z.enum(["calm", "wild"]),
  tail: z.object({ length: z.number() }).nullable(),
  bows: z.array(z.object({ color: z.string() })).optional(),
});

const kiteRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/kites/{id}",
  security: noAuth,
  request: {
    params: pathParams("projectId").extend(idParam("Kite ID")),
    body: jsonBody(z.object({ name: z.string() })),
  },
  responses: {
    200: jsonResponse(z.object({ kite: kiteSchema }), "The kite"),
    204: { description: "Kite flown away" },
    400: badRequest("Invalid body, or no wind"),
    404: refusal("Kite not found"),
  },
});

let d1: D1Database;
let dispose: () => Promise<void>;
let workspaceId: string;
let projectId: string;

beforeAll(async () => {
  ({ d1, dispose } = await createTestD1());
  await seedUser(d1);
  await seedUser(d1, TEST_USER_2);
  workspaceId = await seedWorkspace(d1, TEST_USER.id);
  projectId = await seedProject(d1, workspaceId);
  await seedLabel(d1, projectId, "sky");
});

afterAll(async () => {
  await dispose();
});

const kite = { id: "k1", mood: "calm", tail: { length: 3 } };

function replyWith(reply: (c: Context<AppEnv>) => Response) {
  const routes = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });
  registerRoute(routes, kiteRoute, reply);
  routes.post("/kites/undocumented", (c) => c.json({ ok: true }));
  return documentedApi(routes, fakeAuth(d1));
}

const flyKite = (body: unknown = { name: "Red" }) =>
  jsonRequest("POST", "/projects/p1/kites/k1", body);

describe("documentedApi accepts what a route declares", () => {
  it.each([
    ["every declared field", { kite: { ...kite, bows: [{ color: "red" }] } }],
    ["an absent optional field", { kite }],
    ["a null where null is declared", { kite: { ...kite, tail: null } }],
  ])("%s", async (_, body) => {
    const reply = await replyWith((c) => c.json(body))(flyKite());
    expect(reply).toMatchObject({ status: 200, body });
  });

  it("a declared reply without a body", async () => {
    const reply = await replyWith((c) => c.body(null, 204))(flyKite());
    expect(reply).toMatchObject({ status: 204, body: undefined });
  });

  it("either arm of a declared union", async () => {
    const send = replyWith((c) => errorResponse(c, "No wind", 400));
    expect((await send(flyKite())).body).toMatchObject({ error: "No wind" });
    expect((await send(flyKite({}))).body).toMatchObject({
      error: "Validation failed",
      details: [{ path: "name" }],
    });
  });
});

describe("documentedApi refuses", () => {
  it.each<[string, (c: Context<AppEnv>) => Response, RegExp]>([
    [
      "an undeclared field",
      (c) => c.json({ kite, owner: "u1" }),
      /^POST \/projects\/\{projectId\}\/kites\/\{id\} replied 200.*Unrecognized key: "owner"/s,
    ],
    [
      "an undeclared field inside a nullable object",
      (c) => c.json({ kite: { ...kite, tail: { length: 3, knots: 2 } } }),
      /Unrecognized key: "knots"/,
    ],
    [
      "an undeclared field inside an optional array",
      (c) => c.json({ kite: { ...kite, bows: [{ color: "red", size: 1 }] } }),
      /Unrecognized key: "size"/,
    ],
    [
      "an undeclared field in a union arm",
      (c) => errorResponse(c, "No wind", 400, { wind: 0 }),
      /Unrecognized key: "wind"/,
    ],
    ["a missing field", (c) => c.json({ kite: { id: "k1", mood: "calm" } }), /kite\.tail/],
    ["a value outside an enum", (c) => c.json({ kite: { ...kite, mood: "sad" } }), /kite\.mood/],
    ["an undeclared status", (c) => c.json({ kite }, 201), /replied 201, which it doesn't declare/],
    ["a body where none is declared", () => new Response("bye", { status: 404 }), /text\/plain/],
  ])("%s", async (_, reply, message) => {
    await expect(replyWith(reply)(flyKite())).rejects.toThrow(message);
  });

  it("a body on a status declared without one", async () => {
    const routes = new OpenAPIHono<AppEnv>();
    registerRoute(
      routes,
      createRoute({ method: "get", path: "/kites", responses: { 200: { description: "Gone" } } }),
      () => new Response("still here")
    );
    await expect(documentedApi(routes, fakeAuth(d1))(jsonRequest("GET", "/kites"))).rejects.toThrow(
      /declares no body/
    );
  });

  it("a route the spec doesn't have, and a path no route serves", async () => {
    const send = replyWith((c) => c.json({ kite }));
    await expect(send(jsonRequest("POST", "/kites/undocumented"))).rejects.toThrow(
      "POST /kites/undocumented isn't documented"
    );
    await expect(send(jsonRequest("GET", "/nowhere"))).rejects.toThrow("No route serves");
  });
});

describe("documentedApi matches each reply to its own request", () => {
  it("when several are in flight", async () => {
    const send = documentedApi(api, fakeAuth(d1));
    const replies = await Promise.all([
      send(jsonRequest("GET", `/projects/${projectId}/labels`)),
      send(jsonRequest("GET", `/workspaces/${workspaceId}/labels`)),
    ]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
  });
});

describe("documentedApi on the real API", () => {
  it("checks a documented route's reply and its guard's refusal", async () => {
    const send = documentedApi(api, fakeAuth(d1));
    const listed = await send<{ labels: { name: string }[] }>(
      jsonRequest("GET", `/projects/${projectId}/labels`)
    );
    expect(listed.status).toBe(200);
    expect(listed.body.labels.map((label) => label.name)).toEqual(["sky"]);

    const sendAsOutsider = documentedApi(api, fakeAuth(d1, TEST_USER_2));
    const refused = await sendAsOutsider(jsonRequest("GET", `/projects/${projectId}/labels`));
    expect(refused.status).toBe(403);
  });
});

describe("registerRoute compiles only handlers that reply as declared", () => {
  type Accepted<H extends (c: Context<AppEnv>) => unknown> = Parameters<
    typeof registerRoute<typeof kiteRoute, H>
  >[2];

  it("accepts declared bodies, declared refusals and empty replies", () => {
    const declared = (c: Context<AppEnv>, found?: z.infer<typeof kiteSchema>) =>
      found ? c.json({ kite: found }) : errorResponse(c, "Kite not found", 404);
    const empty = (c: Context<AppEnv>) => c.body(null, 204);
    expectTypeOf(declared).toExtend<Accepted<typeof declared>>();
    expectTypeOf(empty).toExtend<Accepted<typeof empty>>();
  });

  it("names a missing field, a wrong type and an undeclared status", () => {
    const missing = (c: Context<AppEnv>) => c.json({ kite: { id: "k1", mood: "calm" } });
    const wrongType = (c: Context<AppEnv>) => c.json({ kite: { ...kite, tail: 7 } });
    const wrongStatus = (c: Context<AppEnv>) => c.json({ kite }, 201);
    expectTypeOf(missing).not.toExtend<Accepted<typeof missing>>();
    expectTypeOf(wrongType).not.toExtend<Accepted<typeof wrongType>>();
    expectTypeOf(wrongStatus).not.toExtend<Accepted<typeof wrongStatus>>();
  });
});
