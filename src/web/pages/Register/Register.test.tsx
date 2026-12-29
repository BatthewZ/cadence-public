import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockNavigate = vi.fn();

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockSignUpEmail = vi.fn();

vi.mock("@/web/lib/auth/auth-client", () => ({
  signUp: {
    email: (...args: unknown[]): Promise<{ error: null | { message?: string } }> =>
      mockSignUpEmail(...args) as Promise<{ error: null | { message?: string } }>,
  },
}));

vi.mock("@/web/hooks/use-document-title", () => ({
  useDocumentTitle: vi.fn(),
}));

import Register from "./Register";

function renderRegister({ route = "/register" }: { route?: string } = {}) {
  const user = userEvent.setup();
  const result = render(
    <MemoryRouter initialEntries={[route]}>
      <Register />
    </MemoryRouter>
  );
  return { user, ...result };
}

function getNameInput() {
  return screen.getByLabelText("Name");
}

function getEmailInput() {
  return screen.getByLabelText("Email");
}

function getPasswordInput() {
  return screen.getByLabelText("Password");
}

function getConfirmPasswordInput() {
  return screen.getByLabelText("Confirm Password");
}

function getSubmitButton() {
  return screen.getByRole("button", { name: /create account/i });
}

describe("Register", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignUpEmail.mockResolvedValue({ error: null });
  });

  it("renders name, email, password, confirm password fields and submit button", () => {
    renderRegister();

    expect(getNameInput()).toBeInTheDocument();
    expect(getEmailInput()).toBeInTheDocument();
    expect(getPasswordInput()).toBeInTheDocument();
    expect(getConfirmPasswordInput()).toBeInTheDocument();
    expect(getSubmitButton()).toBeInTheDocument();
    expect(getSubmitButton()).toHaveTextContent("Create Account");
  });

  it("shows validation errors when submitting with empty fields", async () => {
    const { user } = renderRegister();

    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByText("Name is required")).toBeInTheDocument();
    });
    expect(screen.getByText("Invalid email")).toBeInTheDocument();
    expect(screen.getByText("Password must be at least 8 characters")).toBeInTheDocument();
    expect(screen.getByText("Please confirm your password")).toBeInTheDocument();

    expect(mockSignUpEmail).not.toHaveBeenCalled();
  });

  it("shows password mismatch error when passwords differ", async () => {
    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password2");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByText("Passwords do not match")).toBeInTheDocument();
    });

    expect(mockSignUpEmail).not.toHaveBeenCalled();
  });

  it("shows password requirements when user types in password field", async () => {
    const { user } = renderRegister();

    expect(screen.queryByLabelText("Password requirements")).not.toBeInTheDocument();

    await user.type(getPasswordInput(), "a");

    await waitFor(() => {
      expect(screen.getByLabelText("Password requirements")).toBeInTheDocument();
    });

    expect(screen.getByText("At least 8 characters")).toBeInTheDocument();
    expect(screen.getByText("Contains an uppercase letter")).toBeInTheDocument();
    expect(screen.getByText("Contains a lowercase letter")).toBeInTheDocument();
    expect(screen.getByText("Contains a number")).toBeInTheDocument();
  });

  it("calls signUp.email with correct data on valid submission", async () => {
    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(mockSignUpEmail).toHaveBeenCalledWith({
        name: "Test User",
        email: "test@example.com",
        password: "Password1",
        callbackURL: "/",
      });
    });
  });

  it("passes a ?redirect= destination through as the verification callback", async () => {
    const { user } = renderRegister({ route: "/register?redirect=%2Finvite%2Fabc123" });

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(mockSignUpEmail).toHaveBeenCalledWith(
        expect.objectContaining({ callbackURL: "/invite/abc123" })
      );
    });
  });

  it("ignores an off-site ?redirect= destination", async () => {
    const { user } = renderRegister({
      route: "/register?redirect=https%3A%2F%2Fevil.example%2Fphish",
    });

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(mockSignUpEmail).toHaveBeenCalledWith(expect.objectContaining({ callbackURL: "/" }));
    });
  });

  it("shows a check-your-email state instead of entering the app", async () => {
    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/verification link/i);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("test@example.com");
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("displays server-side error message from signUp", async () => {
    mockSignUpEmail.mockResolvedValue({
      error: { message: "Email already in use" },
    });

    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "taken@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Email already in use");
    });

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("displays fallback error when signUp error message is empty", async () => {
    mockSignUpEmail.mockResolvedValue({
      error: { message: undefined },
    });

    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Failed to register");
    });
  });

  it("displays network error when signUp rejects", async () => {
    mockSignUpEmail.mockRejectedValue(new Error("Network failure"));

    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Network error. Please try again.");
    });
  });

  it("has a sign in link that points to /login", () => {
    renderRegister();

    const signInLink = screen.getByRole("link", { name: /sign in/i });
    expect(signInLink).toBeInTheDocument();
    expect(signInLink).toHaveAttribute("href", "/login");
  });

  it("disables submit button and shows loading text during submission", async () => {
    let resolveSignUp!: (value: { error: null }) => void;
    mockSignUpEmail.mockImplementation(
      () =>
        new Promise<{ error: null }>((resolve) => {
          resolveSignUp = resolve;
        })
    );

    const { user } = renderRegister();

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /creating account/i })).toBeDisabled();
    });

    resolveSignUp({ error: null });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/verification link/i);
    });
    expect(screen.queryByRole("button", { name: /create account/i })).toBeNull();
  });

  it("clears field error when user types in the errored field", async () => {
    const { user } = renderRegister();

    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(screen.getByText("Name is required")).toBeInTheDocument();
    });

    await user.type(getNameInput(), "A");

    await waitFor(() => {
      expect(screen.queryByText("Name is required")).not.toBeInTheDocument();
    });
  });

  it("links the Terms without asking the user to accept them here", async () => {
    const { user } = renderRegister();

    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("link", { name: /terms of service/i })).toHaveAttribute(
      "href",
      "/terms"
    );
    expect(screen.getByRole("link", { name: /privacy policy/i })).toHaveAttribute(
      "href",
      "/privacy"
    );

    await user.type(getNameInput(), "Test User");
    await user.type(getEmailInput(), "test@example.com");
    await user.type(getPasswordInput(), "Password1");
    await user.type(getConfirmPasswordInput(), "Password1");
    await user.click(getSubmitButton());

    await waitFor(() => {
      expect(mockSignUpEmail).toHaveBeenCalledTimes(1);
    });
  });
});
