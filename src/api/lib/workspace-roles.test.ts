import { describe, expect, it } from "vitest";

import type { WorkspaceRole } from "../../shared/types/roles";
import { mayGrantAdmin, outranks } from "./workspace-roles";

const ROLES: WorkspaceRole[] = ["owner", "admin", "member"];

describe("outranks", () => {
  const EXPECTED: Record<WorkspaceRole, Record<WorkspaceRole, boolean>> = {
    owner: { owner: false, admin: true, member: true },
    admin: { owner: false, admin: false, member: true },
    member: { owner: false, admin: false, member: false },
  };

  for (const actor of ROLES) {
    for (const target of ROLES) {
      const expected = EXPECTED[actor][target];
      it(`${actor} ${expected ? "outranks" : "does not outrank"} ${target}`, () => {
        expect(outranks({ role: actor }, { role: target })).toBe(expected);
      });
    }
  }

  it("is strict, so equal ranks never outrank each other", () => {
    for (const role of ROLES) {
      expect(outranks({ role }, { role })).toBe(false);
    }
  });

  it("fails closed when the actor has no membership row", () => {
    for (const target of ROLES) {
      expect(outranks(undefined, { role: target })).toBe(false);
    }
  });
});

describe("mayGrantAdmin", () => {
  it("lets the owner hand out the admin role", () => {
    expect(mayGrantAdmin({ role: "owner" })).toBe(true);
  });

  it("refuses an admin, so the admin tier is a set only the owner can enlarge", () => {
    expect(mayGrantAdmin({ role: "admin" })).toBe(false);
  });

  it("refuses a plain member", () => {
    expect(mayGrantAdmin({ role: "member" })).toBe(false);
  });

  it("fails closed when the actor has no membership row", () => {
    expect(mayGrantAdmin(undefined)).toBe(false);
  });
});
