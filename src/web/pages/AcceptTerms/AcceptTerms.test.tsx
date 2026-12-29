import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("@/web/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/web/lib/api/client")>()),
  api,
}));

import { TosGuard } from "@/web/components/guards/TosGuard";

import { AcceptTerms } from "./AcceptTerms";

let accepted: boolean;

beforeEach(() => {
  accepted = false;
  api.get.mockReset().mockImplementation(async () => {
    const reply = { accepted, currentVersion: "1" };
    await new Promise((resolve) => setTimeout(resolve, 50));
    return reply;
  });
  api.post.mockReset();
});

async function askedForTerms() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route
            path="/"
            element={
              <TosGuard>
                <div>app</div>
              </TosGuard>
            }
          />
          <Route path="/accept-terms" element={<AcceptTerms />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  await userEvent.click(await screen.findByRole("checkbox"));
  await userEvent.click(screen.getByRole("button", { name: "Accept and Continue" }));
}

it("lets the person in once the server has stored their acceptance", async () => {
  api.post.mockImplementation(() => {
    accepted = true;
    return Promise.resolve({ accepted });
  });
  await askedForTerms();

  expect(await screen.findByText("app")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Terms of Service" })).not.toBeInTheDocument();
});

it("keeps asking when the acceptance could not be stored", async () => {
  api.post.mockRejectedValue(new Error("unavailable"));
  await askedForTerms();

  expect(await screen.findByText(/Failed to accept Terms of Service/)).toBeInTheDocument();
  expect(screen.queryByText("app")).not.toBeInTheDocument();
});
