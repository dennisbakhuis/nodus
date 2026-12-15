import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthCallbackPage } from "../../src/shared/AuthCallbackPage";

const adoptToken = vi.fn(async () => {});

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ adoptToken }),
}));

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthCallbackPage />
    </MemoryRouter>,
  );
}

describe("AuthCallbackPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    adoptToken.mockClear();
  });

  it("collects the token with a POST and adopts it", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ token: "from-cookie" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderAt("/auth/callback");
    await waitFor(() => expect(adoptToken).toHaveBeenCalledWith("from-cookie"));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/entra/complete",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("ignores a token in the URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 })),
    );
    renderAt("/auth/callback?token=planted-by-attacker");
    await waitFor(() =>
      expect(screen.getByText("Sign-in failed.")).toBeInTheDocument(),
    );
    expect(adoptToken).not.toHaveBeenCalled();
  });
});
