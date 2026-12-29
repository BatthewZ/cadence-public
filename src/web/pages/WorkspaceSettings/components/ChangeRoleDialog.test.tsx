import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";

import { ChangeRoleDialog } from "./ChangeRoleDialog";

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

const member: WorkspaceMember = {
  id: "member-2",
  userId: "user-2",
  role: "member",
  joinedAt: "2025-02-15T00:00:00.000Z",
  user: { id: "user-2", name: "Bob", email: "bob@test.com", image: undefined },
};

function renderRoleOptions(canGrantAdmin: boolean): string[] {
  render(
    <ChangeRoleDialog
      open
      onClose={vi.fn()}
      selectedMember={member}
      canGrantAdmin={canGrantAdmin}
      newRole="member"
      onNewRoleChange={vi.fn()}
      updatingRole={false}
      roleError={null}
      onSubmit={vi.fn()}
    />
  );
  const select = document.getElementById("new-role");
  if (select?.tagName !== "SELECT") {
    throw new Error(`expected #new-role to be a <select>, got ${select?.tagName ?? "nothing"}`);
  }
  return Array.from(select.querySelectorAll("option")).map((option) => option.value);
}

describe("ChangeRoleDialog", () => {
  it("offers the Admin role when the viewer may grant it", () => {
    expect(renderRoleOptions(true)).toEqual(["admin", "member"]);
  });

  it("withholds the Admin role when the viewer may not grant it", () => {
    expect(renderRoleOptions(false)).toEqual(["member"]);
    expect(screen.queryByRole("option", { name: "Admin" })).toBeNull();
  });
});
