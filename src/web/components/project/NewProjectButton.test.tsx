import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCanCreateProject = { value: true };
vi.mock("@/web/hooks/use-permissions", async () => {
  const actual = await vi.importActual<typeof import("@/web/hooks/use-permissions")>(
    "@/web/hooks/use-permissions"
  );
  return {
    ...actual,
    useWorkspacePermissions: () => ({ canCreateProject: mockCanCreateProject.value }),
  };
});

import { PROJECT_CREATION_DENIED_HINT } from "@/web/hooks/use-permissions";

import { NewProjectButton } from "./NewProjectButton";

describe("NewProjectButton", () => {
  beforeEach(() => {
    mockCanCreateProject.value = true;
  });

  it("is clickable when the workspace allows project creation", async () => {
    const onClick = vi.fn();
    render(<NewProjectButton onClick={onClick} />);

    await userEvent.click(screen.getByRole("button", { name: /new project/i }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("uses the caller's label when given one", () => {
    render(<NewProjectButton onClick={vi.fn()} label="Create Project" />);

    expect(screen.getByRole("button", { name: "Create Project" })).toBeInTheDocument();
  });

  it("disables the button when project creation is refused", () => {
    mockCanCreateProject.value = false;
    render(<NewProjectButton onClick={vi.fn()} />);

    expect(screen.getByRole("button", { name: /new project/i })).toBeDisabled();
  });

  it("does not fire onClick when refused", async () => {
    mockCanCreateProject.value = false;
    const onClick = vi.fn();
    render(<NewProjectButton onClick={onClick} />);

    await userEvent.click(screen.getByRole("button", { name: /new project/i }));

    expect(onClick).not.toHaveBeenCalled();
  });

  it("explains the refusal on hover", async () => {
    mockCanCreateProject.value = false;
    render(<NewProjectButton onClick={vi.fn()} />);

    await userEvent.hover(screen.getByRole("button", { name: /new project/i }).parentElement!);

    await waitFor(() => {
      expect(screen.getByText(PROJECT_CREATION_DENIED_HINT)).toBeInTheDocument();
    });
  });

  it("shows no tooltip when creation is allowed", async () => {
    render(<NewProjectButton onClick={vi.fn()} />);

    await userEvent.hover(screen.getByRole("button", { name: /new project/i }));

    expect(screen.queryByText(PROJECT_CREATION_DENIED_HINT)).not.toBeInTheDocument();
  });

  it("disables for an unrelated reason without borrowing the permission wording", async () => {
    render(<NewProjectButton onClick={vi.fn()} disabled />);

    const button = screen.getByRole("button", { name: /new project/i });
    expect(button).toBeDisabled();

    await userEvent.hover(button);
    expect(screen.queryByText(PROJECT_CREATION_DENIED_HINT)).not.toBeInTheDocument();
  });
});
