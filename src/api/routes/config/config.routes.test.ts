import { describe, expect, it } from "vitest";

import type { AppBindings } from "../../env";
import configRoutes from "./config.routes";

function buildEnv(overrides: Partial<AppBindings> = {}): AppBindings {
  return {
    DB: {} as D1Database,
    BETTER_AUTH_SECRET: "test",
    BETTER_AUTH_URL: "http://localhost",
    TOKEN_HASH_PEPPER: "test-pepper",
    ASSETS: {} as Fetcher,
    ...overrides,
  };
}

describe("GET /config", () => {
  it("returns features.unsplash=true when UNSPLASH_ACCESS_KEY is set", async () => {
    const res = await configRoutes.request(
      "/config",
      { method: "GET" },
      buildEnv({ UNSPLASH_ACCESS_KEY: "some-key" })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ features: { unsplash: boolean } }>();
    expect(body.features.unsplash).toBe(true);
  });

  it("returns features.unsplash=false when UNSPLASH_ACCESS_KEY is missing", async () => {
    const res = await configRoutes.request("/config", { method: "GET" }, buildEnv());

    expect(res.status).toBe(200);
    const body = await res.json<{ features: { unsplash: boolean } }>();
    expect(body.features.unsplash).toBe(false);
  });

  it("returns features.unsplash=false when UNSPLASH_ACCESS_KEY is empty", async () => {
    const res = await configRoutes.request(
      "/config",
      { method: "GET" },
      buildEnv({ UNSPLASH_ACCESS_KEY: "" })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ features: { unsplash: boolean } }>();
    expect(body.features.unsplash).toBe(false);
  });

  it("returns features.unsplash=false when UNSPLASH_ACCESS_KEY is whitespace", async () => {
    const res = await configRoutes.request(
      "/config",
      { method: "GET" },
      buildEnv({ UNSPLASH_ACCESS_KEY: "   " })
    );

    expect(res.status).toBe(200);
    const body = await res.json<{ features: { unsplash: boolean } }>();
    expect(body.features.unsplash).toBe(false);
  });

  it("sets Cache-Control: private, max-age=300", async () => {
    const res = await configRoutes.request(
      "/config",
      { method: "GET" },
      buildEnv({ UNSPLASH_ACCESS_KEY: "some-key" })
    );

    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300");
  });

  it("is accessible without authentication", async () => {
    const res = await configRoutes.request("/config", { method: "GET" }, buildEnv());
    expect(res.status).toBe(200);
  });
});
