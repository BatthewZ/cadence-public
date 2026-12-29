import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";

import { RoleNotice } from "./RoleNotice";

const retryRoster = vi.fn();

function renderNotice(rosterStatus: ComponentProps<typeof RoleNotice>["rosterStatus"]) {
  retryRoster.mockClear();
  const notice = (props: Partial<ComponentProps<typeof RoleNotice>>) => (
    <RoleNotice
      isResolved={false}
      rosterStatus={rosterStatus}
      retryRoster={retryRoster}
      {...props}
    />
  );
  const { rerender } = render(notice({}));
  return (props: Partial<ComponentProps<typeof RoleNotice>>) => rerender(notice(props));
}

const notice = () => screen.queryByText(/Your role in this project/);

it("says nothing while the role loads for the first time, or once it is known", () => {
  const update = renderNotice("loading");
  expect(notice()).not.toBeInTheDocument();
  update({ rosterStatus: "failed", isResolved: true });
  expect(notice()).not.toBeInTheDocument();
});

it("stays, with a busy button that keeps focus, while a retry runs", async () => {
  const update = renderNotice("failed");
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retryRoster).toHaveBeenCalledOnce();

  update({ rosterStatus: "loading" });
  expect(notice()).toBeInTheDocument();
  const busy = screen.getByRole("button", { name: "Retrying…" });
  expect(busy).toHaveFocus();
  await userEvent.click(busy);
  expect(retryRoster).toHaveBeenCalledOnce();

  update({ rosterStatus: "failed" });
  expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus();
});

it("says a role that isn't on this device needs a connection, and offers no retry", () => {
  renderNotice("offline");
  expect(notice()).toHaveTextContent("isn’t saved on this device");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
