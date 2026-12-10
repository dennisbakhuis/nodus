import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { PasswordChangeModal } from "../../src/shared/PasswordChangeModal";
import { ApiError } from "../../src/api/client";

const changeMyPassword = vi.fn();

vi.mock("../../src/api/password", () => ({
  changeMyPassword: (...a: unknown[]) => changeMyPassword(...a),
}));

const refreshUser = vi.fn();
const logout = vi.fn();
let mockAuth: {
  isAuthenticated: boolean;
  user: { must_change_password?: boolean } | null;
  refreshUser: () => void;
  logout: () => void;
};

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

function renderModal() {
  return render(
    <MemoryRouter>
      <PasswordChangeModal />
    </MemoryRouter>,
  );
}

const FIELDS = ["Current password", "New password", "New password again"];

function fill(label: string, value: string) {
  const input = document.querySelectorAll('input[type="password"]')[
    FIELDS.indexOf(label)
  ];
  if (!input) throw new Error(`No password field ${label}`);
  fireEvent.change(input, { target: { value } });
}

describe("PasswordChangeModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    changeMyPassword.mockResolvedValue(undefined);
    mockAuth = {
      isAuthenticated: true,
      user: { must_change_password: true },
      refreshUser,
      logout,
    };
  });

  it("stays away when the account need not change its password", () => {
    mockAuth.user = { must_change_password: false };
    renderModal();
    expect(screen.queryByText("Choose a new password")).toBeNull();
  });

  it("changes the password and refreshes the user", async () => {
    renderModal();
    fill("Current password", "start1");
    fill("New password", "fresh-one");
    fill("New password again", "fresh-one");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() =>
      expect(changeMyPassword).toHaveBeenCalledWith("start1", "fresh-one"),
    );
    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
  });

  it("refuses two different new passwords without calling the server", () => {
    renderModal();
    fill("Current password", "start1");
    fill("New password", "fresh-one");
    fill("New password again", "fresh-two");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(screen.getByRole("alert").textContent).toContain("not the same");
    expect(changeMyPassword).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the current password is wrong", async () => {
    changeMyPassword.mockRejectedValue(
      new ApiError(400, "API error 400", {
        detail: "Current password is incorrect",
      }),
    );
    renderModal();
    fill("Current password", "nope");
    fill("New password", "fresh-one");
    fill("New password again", "fresh-one");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Current password is incorrect",
      ),
    );
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("offers a way out by signing out", () => {
    renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(logout).toHaveBeenCalled();
  });
});
