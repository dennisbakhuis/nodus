import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../src/shared/AuthContext";
import { clearToken, setToken } from "../../src/shared/tokenStore";
import {
  invalidateHelpPage,
  loadHelpPage,
  peekHelpPage,
} from "../../src/help/loadHelpContent";

const getHelpPage = vi.fn();
vi.mock("../../src/api/helpPages", () => ({
  getHelpPage: (...a: unknown[]) => getHelpPage(...a),
}));

vi.mock("../../src/api/capabilities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/api/capabilities")>()),
  getCapabilityConfig: () => Promise.reject(new Error("defaults")),
}));

const profile = {
  id: "u1",
  username: "ann",
  first_name: "Ann",
  last_name: "Ash",
  role: "reader",
  mfa_enabled: false,
};

function jsonResponse(body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}

function Probe() {
  const { user, logout } = useAuth();
  return (
    <>
      <span data-testid="who">{user?.username ?? "anonymous"}</span>
      <button onClick={() => void logout()}>Log out</button>
    </>
  );
}

describe("help page cache and the signed-in user", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateHelpPage();
    clearToken();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/api/auth/config") {
          return jsonResponse({ auth_enabled: true, providers: ["local"] });
        }
        if (url === "/api/auth/me") return jsonResponse(profile);
        return Promise.resolve(new Response("{}", { status: 200 }));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearToken();
    invalidateHelpPage();
  });

  it("drops a cached override when the user logs out", async () => {
    setToken("token-1");
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("who")).toHaveTextContent("ann"),
    );

    getHelpPage.mockResolvedValue({
      slug: "manage-users",
      markdown: "# Internal override",
      base_hash: "h",
      updated_at: "2026-12-03T10:00:00Z",
      updated_by_name: "Ann Ash",
    });
    await act(async () => {
      await loadHelpPage("manage-users");
    });
    expect(peekHelpPage("manage-users").source).toBe("override");

    await userEvent.click(screen.getByRole("button", { name: "Log out" }));

    await waitFor(() =>
      expect(screen.getByTestId("who")).toHaveTextContent("anonymous"),
    );
    expect(peekHelpPage("manage-users").source).toBe("bundled");
  });
});
