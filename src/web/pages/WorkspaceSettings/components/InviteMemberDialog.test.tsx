import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { InviteMemberDialog } from "./InviteMemberDialog";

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

function renderRoleOptions(canGrantAdmin: boolean): string[] {
  render(
    <InviteMemberDialog
      open
      onClose={vi.fn()}
      inviteEmail="colleague@example.com"
      onInviteEmailChange={vi.fn()}
      inviteRole="member"
      onInviteRoleChange={vi.fn()}
      canGrantAdmin={canGrantAdmin}
      inviting={false}
      inviteError={null}
      onSubmit={vi.fn()}
    />
  );
  const select = document.getElementById("invite-role");
  if (select?.tagName !== "SELECT") {
    throw new Error(`expected #invite-role to be a <select>, got ${select?.tagName ?? "nothing"}`);
  }
  return Array.from(select.querySelectorAll("option")).map((option) => option.value);
}

describe("InviteMemberDialog", () => {
  it("offers the Admin role when the viewer may grant it", () => {
    expect(renderRoleOptions(true)).toEqual(["admin", "member"]);
  });

  it("withholds the Admin role when the viewer may not grant it", () => {
    expect(renderRoleOptions(false)).toEqual(["member"]);
    expect(screen.queryByRole("option", { name: "Admin" })).toBeNull();
  });
});
