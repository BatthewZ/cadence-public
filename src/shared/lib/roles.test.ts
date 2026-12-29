import { describe, expect, it } from "vitest";

import { effectiveProjectRole, isWorkspaceAdmin } from "./roles";

describe("isWorkspaceAdmin", () => {
  it.each([
    ["owner", true],
    ["admin", true],
    ["member", false],
    [null, false],
    [undefined, false],
  ] as const)("%s → %s", (role, expected) => {
    expect(isWorkspaceAdmin(role)).toBe(expected);
  });
});

describe("effectiveProjectRole", () => {
  it.each(["owner", "admin"] as const)(
    "elevates a workspace %s to project admin whatever their project role",
    (workspaceRole) => {
      for (const projectRole of ["admin", "member", "viewer", null] as const) {
        expect(effectiveProjectRole(workspaceRole, projectRole)).toEqual({
          role: "admin",
          source: "workspace",
        });
      }
    }
  );

  it.each(["admin", "member", "viewer"] as const)(
    "gives a workspace member their own project role: %s",
    (projectRole) => {
      expect(effectiveProjectRole("member", projectRole)).toEqual({
        role: projectRole,
        source: "project",
      });
    }
  );

  it("gives a workspace member who is not on the project no access", () => {
    expect(effectiveProjectRole("member", null)).toBeNull();
  });

  it.each(["admin", "member", "viewer", null] as const)(
    "gives someone outside the workspace no access, project role %s included",
    (projectRole) => {
      expect(effectiveProjectRole(null, projectRole)).toBeNull();
    }
  );
});
