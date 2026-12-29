import { describe, expect, it } from "vitest";

import {
  DEFAULT_WORKSPACE_POLICY,
  resolveWorkspacePolicy,
  WORKSPACE_POLICY_KEYS,
} from "./workspace-policy";

describe("DEFAULT_WORKSPACE_POLICY", () => {
  it("allows member project creation, preserving the behaviour every existing workspace had", () => {
    expect(DEFAULT_WORKSPACE_POLICY.allowMemberProjectCreation).toBe(true);
  });

  it("exposes a key list that covers every field of the defaults", () => {
    expect([...WORKSPACE_POLICY_KEYS].sort()).toEqual(Object.keys(DEFAULT_WORKSPACE_POLICY).sort());
  });
});

describe("resolveWorkspacePolicy — absence means default", () => {
  it("resolves null (never configured) to the defaults", () => {
    expect(resolveWorkspacePolicy(null)).toEqual(DEFAULT_WORKSPACE_POLICY);
  });

  it("resolves undefined to the defaults", () => {
    expect(resolveWorkspacePolicy(undefined)).toEqual(DEFAULT_WORKSPACE_POLICY);
  });

  it("resolves an empty string to the defaults", () => {
    expect(resolveWorkspacePolicy("")).toEqual(DEFAULT_WORKSPACE_POLICY);
  });

  it("resolves an empty object to the defaults", () => {
    expect(resolveWorkspacePolicy("{}")).toEqual(DEFAULT_WORKSPACE_POLICY);
  });

  it("fills a missing key from the defaults while honouring the keys present", () => {
    const resolved = resolveWorkspacePolicy(JSON.stringify({}));
    expect(resolved.allowMemberProjectCreation).toBe(
      DEFAULT_WORKSPACE_POLICY.allowMemberProjectCreation
    );
  });
});

describe("resolveWorkspacePolicy — stored values win", () => {
  it("honours an explicit false", () => {
    expect(resolveWorkspacePolicy('{"allowMemberProjectCreation":false}')).toEqual({
      allowMemberProjectCreation: false,
    });
  });

  it("honours an explicit true", () => {
    expect(resolveWorkspacePolicy('{"allowMemberProjectCreation":true}')).toEqual({
      allowMemberProjectCreation: true,
    });
  });

  it("ignores keys it does not know about", () => {
    const resolved = resolveWorkspacePolicy(
      '{"allowMemberProjectCreation":false,"somethingFromTheFuture":true}'
    );
    expect(resolved).toEqual({ allowMemberProjectCreation: false });
  });

  it("returns a fresh object each call so callers cannot mutate the shared defaults", () => {
    const first = resolveWorkspacePolicy(null);
    first.allowMemberProjectCreation = false;
    expect(resolveWorkspacePolicy(null).allowMemberProjectCreation).toBe(true);
    expect(DEFAULT_WORKSPACE_POLICY.allowMemberProjectCreation).toBe(true);
  });
});

describe("resolveWorkspacePolicy — total over malformed input", () => {
  it.each([
    ["invalid JSON", "{not json"],
    ["a bare string", '"nope"'],
    ["a number", "42"],
    ["a boolean", "true"],
    ["null literal", "null"],
    ["an array", '["allowMemberProjectCreation"]'],
  ])("resolves %s to the defaults without throwing", (_label, stored) => {
    expect(() => resolveWorkspacePolicy(stored)).not.toThrow();
    expect(resolveWorkspacePolicy(stored)).toEqual(DEFAULT_WORKSPACE_POLICY);
  });

  it.each([
    ["a string", '{"allowMemberProjectCreation":"false"}'],
    ["a number", '{"allowMemberProjectCreation":0}'],
    ["null", '{"allowMemberProjectCreation":null}'],
    ["an object", '{"allowMemberProjectCreation":{"value":false}}'],
  ])("falls back to the default when a key holds %s", (_label, stored) => {
    expect(resolveWorkspacePolicy(stored).allowMemberProjectCreation).toBe(true);
  });

  it("keeps valid keys when an unrelated key is malformed", () => {
    const resolved = resolveWorkspacePolicy(
      '{"allowMemberProjectCreation":false,"futureToggle":"garbage"}'
    );
    expect(resolved.allowMemberProjectCreation).toBe(false);
  });
});
