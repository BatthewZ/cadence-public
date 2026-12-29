import fs from "node:fs";

import { describe, expect, it } from "vitest";

import { renderEndpointDocs } from "../../../scripts/endpoint-docs/render";
import { WEBHOOK_EVENT_TYPES } from "../../shared/types/webhook";
import api, { apiSpec } from "./index";

const page = fs.readFileSync(new URL("../../../docs/api/endpoints.md", import.meta.url), "utf-8");

const NOT_IN_THE_SPEC = {
  "GET /auth/*": "Better Auth's own routes",
  "POST /auth/*": "Better Auth's own routes",
  "GET /openapi.json": "the spec itself",
};

const headingOf = (route: string) => `### \`${route.replace(" ", " /api")}\``;

const operations = Object.entries(apiSpec().paths ?? {}).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    route: `${method.toUpperCase()} ${path}`,
    takesACredential: "x-credential-in-path" in (operation as object),
  }))
);

const sectionOf = (route: string) =>
  page.split(/^(?=##+ )/m).find((section) => section.startsWith(headingOf(route)));

it("docs/api/endpoints.md is up to date (if not, run `bun run docs:endpoints`)", () => {
  expect(page).toBe(renderEndpointDocs(apiSpec()));
});

it("documents every registered route except the ones listed here", () => {
  const registered = api.routes
    .filter(({ method }) => method !== "ALL")
    .map(({ method, path }) => `${method} ${path.replace(/:(\w+)/g, "{$1}")}`);
  const documented = new Set(operations.map(({ route }) => route));
  const missing = [...new Set(registered)].filter((route) => !documented.has(route));
  expect(missing.sort()).toEqual(Object.keys(NOT_IN_THE_SPEC).sort());
});

it("has a section for every documented route", () => {
  expect(operations.length).toBeGreaterThan(0);
  expect(operations.filter(({ route }) => !sectionOf(route)).map(({ route }) => route)).toEqual([]);
});

it("says which routes send each webhook event", () => {
  const rules = page.match(/^- \*\*Webhook events?:\*\*.*$/gm)?.join("\n") ?? "";
  expect(WEBHOOK_EVENT_TYPES.filter((event) => !rules.includes(`\`${event}\``))).toEqual([]);
});

it("warns about the addresses that hold a credential, and only those", () => {
  const warned = operations.filter(({ route }) =>
    sectionOf(route)?.includes("**This address is a credential.**")
  );
  expect(warned.map(({ route }) => route).sort()).toEqual([
    "GET /calendar/feed/{token}",
    "GET /invitations/{token}",
  ]);
  expect(warned.every(({ takesACredential }) => takesACredential)).toBe(true);
});

describe("renderEndpointDocs", () => {
  const operation = {
    tags: ["Boxes"],
    summary: "Open a box",
    description:
      "Opens it. See `GET /boxes/{boxId}`.\n\n**Who:** anyone signed in. **Token scope:** `box:read`.",
    security: [{ bearerAuth: [] }, { cookieAuth: [] }],
    responses: { 200: { description: "The box" } },
  };
  const spec = (changes: object = {}, components: object = {}) => ({
    info: { description: "Read this first." },
    tags: [{ name: "Boxes", description: "Things with lids." }],
    components: { schemas: components },
    paths: { "/boxes/{boxId}": { get: { ...operation, ...changes } } },
  });

  const replying = (schema: object) => ({
    responses: { 200: { description: "The box", content: { "application/json": { schema } } } },
  });

  it("puts the introduction, area, access and links to other routes on the page", () => {
    const text = renderEndpointDocs(spec());
    expect(text).toContain("Read this first.");
    expect(text).toContain("## Boxes\n\nThings with lids.");
    expect(text).toContain("- [`GET /api/boxes/{boxId}`](#get-apiboxesboxid): Open a box");
    expect(text).toContain("See [`GET /api/boxes/{boxId}`](#get-apiboxesboxid).");
    expect(text).toContain("- **Who:** anyone signed in.\n- **Token scope:** `box:read`.");
  });

  it("describes null, limits, nesting and optional fields", () => {
    const text = renderEndpointDocs(
      spec(
        replying({
          type: "object",
          required: ["lid"],
          properties: {
            lid: {
              type: "object",
              required: ["name"],
              properties: {
                name: { type: ["string", "null"], maxLength: 9, example: "Oak | ash" },
              },
            },
            sizes: { type: "array", maxItems: 2, items: { type: "integer", minimum: 1 } },
          },
        })
      )
    );
    expect(text).toMatch(/\| `lid\.name` +\| string or null, at most 9 characters +\|/);
    expect(text).toMatch(
      /\| `sizes` +\| optional array of integers \(at least 1\), at most 2 items +\|/
    );
    expect(text).toContain('"name": "Oak | ash"');
  });

  it("describes an enum's default, and what a map with free names holds", () => {
    const text = renderEndpointDocs(
      spec(
        replying({
          type: "object",
          required: ["size", "changes"],
          properties: {
            size: { type: "string", enum: ["small", "large"], default: "small" },
            changes: {
              type: "object",
              additionalProperties: {
                type: "object",
                required: ["from"],
                properties: { from: { type: "string", description: "Before", example: "oak" } },
              },
            },
          },
        })
      )
    );
    expect(text).toMatch(/\| `size` +\| `small`, `large`, `small` by default +\|/);
    expect(text).toMatch(/\| `changes\.<name>\.from` +\| string +\| Before +\|/);
  });

  it("describes an object that several replies hold once, and links to it", () => {
    const lid = { type: "object", required: ["name"], properties: { name: { type: "string" } } };
    const ref = { $ref: "#/components/schemas/Lid" };
    const text = renderEndpointDocs(
      spec(replying({ type: "object", required: ["a", "b"], properties: { a: ref, b: ref } }), {
        Lid: lid,
      })
    );
    expect(text).toMatch(/\| `a` +\| \[Lid\]\(#lid\) +\|/);
    expect(text.match(/^### Lid$/gm)).toHaveLength(1);
  });

  it.each([
    ["an area without a description", { tags: ["Crates"] }, "Crates"],
    ["a route that doesn't say who may call it", { description: "Opens it." }, "**Who:**"],
    [
      "a mention of a route that doesn't exist",
      { description: "See `GET /lids`.\n\n**Who:** anyone." },
      "GET /lids",
    ],
    [
      "an example it can't make up",
      replying({ type: "object", required: ["hue"], properties: { hue: { type: "string" } } }),
      "hue",
    ],
  ])("refuses %s", (_what, changes, named) => {
    expect(() => renderEndpointDocs(spec(changes))).toThrow(named);
  });
});
