import { describe, expect, it } from "vitest";

import { TOKEN_SCOPES } from "@/shared/constants/token-scopes";

import { SCOPE_GROUPS } from "./types";

describe("SCOPE_GROUPS", () => {
  it("offers every scope the API accepts exactly once", () => {
    const offered = SCOPE_GROUPS.flatMap((group) => group.scopes.map((scope) => scope.value));
    expect([...offered].sort()).toEqual([...TOKEN_SCOPES].sort());
  });
});
