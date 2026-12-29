import { expect, it } from "vitest";

import api, { apiSpec } from "./index";

const CREDENTIAL_IN_PATH = /\{token\}/;

const published = async () => {
  const res = await api.request("/openapi.json");
  return (await res.json<{ paths: Record<string, unknown> }>()).paths;
};

it("leaves out addresses that carry a live credential, which people would paste into Try it", async () => {
  expect(Object.keys(await published()).filter((path) => CREDENTIAL_IN_PATH.test(path))).toEqual(
    []
  );
});

it("publishes every other documented address", async () => {
  const documented = Object.keys(apiSpec().paths ?? {});
  expect(documented).toContain("/calendar/feed/{token}");
  expect(Object.keys(await published())).toEqual(
    documented.filter((path) => !CREDENTIAL_IN_PATH.test(path))
  );
});

it("describes values that can be null the way the version it claims does", () => {
  const spec = apiSpec();
  expect(spec.openapi).toMatch(/^3\.1\./);
  const text = JSON.stringify(spec);
  expect(text).toContain('"null"]');
  expect(text).not.toContain('"nullable":');
  expect(text).not.toMatch(/"exclusiveM(in|ax)imum":(true|false)/);
});
