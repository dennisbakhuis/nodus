import {
  render,
  screen,
  waitFor,
  within,
  fireEvent,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { UsersPage } from "../../src/manage/UsersPage";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import type { UserAdminRead } from "../../src/api/users";

const listUsers = vi.fn();
const createUser = vi.fn();
const updateUser = vi.fn();
const deleteUser = vi.fn();
const getEntraConfig = vi.fn();
const getSetting = vi.fn();
const getPersonCandidates = vi.fn();
const getUserLinkedPerson = vi.fn();
const resetUserMfa = vi.fn();

vi.mock("../../src/manage/api", () => ({
  listUsers: (...a: unknown[]) => listUsers(...a),
  createUser: (...a: unknown[]) => createUser(...a),
  updateUser: (...a: unknown[]) => updateUser(...a),
  resetUserPassword: vi.fn(),
  resetUserMfa: (...a: unknown[]) => resetUserMfa(...a),
  deleteUser: (...a: unknown[]) => deleteUser(...a),
  getEntraConfig: (...a: unknown[]) => getEntraConfig(...a),
  getPersonCandidates: (...a: unknown[]) => getPersonCandidates(...a),
  getUserLinkedPerson: (...a: unknown[]) => getUserLinkedPerson(...a),
  getSetting: (...a: unknown[]) => getSetting(...a),
  upsertSetting: vi.fn(),
}));

let mockAuth: { authEnabled: boolean; providers: string[] };

vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => mockAuth,
}));

function localUser(over: Partial<UserAdminRead> = {}): UserAdminRead {
  return {
    id: "u-local",
    username: "alice",
    first_name: "Alice",
    last_name: "Anderson",
    role: "writer",
    is_active: true,
    mfa_enabled: false,
    must_change_password: false,
    entra_oid: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function entraUser(over: Partial<UserAdminRead> = {}): UserAdminRead {
  return localUser({
    id: "u-entra",
    username: "bob",
    first_name: "Bob",
    last_name: "Brown",
    role: "reader",
    entra_oid: "oid-123",
    ...over,
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <UsersPage />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

describe("UsersPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth = { authEnabled: true, providers: ["local"] };
    getSetting.mockResolvedValue({ key: "x", value: "false" });
    getEntraConfig.mockResolvedValue({
      enabled: true,
      app_role_values: ["admin", "writer", "reader", "public_reader"],
      groups: [],
    });
    listUsers.mockResolvedValue([localUser()]);
    createUser.mockResolvedValue(localUser());
    updateUser.mockResolvedValue(localUser());
    deleteUser.mockResolvedValue(localUser());
    getPersonCandidates.mockResolvedValue([]);
    getUserLinkedPerson.mockResolvedValue({
      person: { id: "p1", full_name: "Alice Anderson", company: "Acme" },
      topic_link_count: 0,
    });
  });

  it("shows Edit and Delete actions for a local user", async () => {
    renderPage();
    const cell = await screen.findByText("alice");
    const row = cell.closest("tr") as HTMLElement;
    expect(
      within(row).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Delete" }),
    ).toBeInTheDocument();
  });

  it("submits username/name changes from the edit modal", async () => {
    renderPage();
    const cell = await screen.findByText("alice");
    const row = cell.closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Username/i), {
      target: { value: "alice2" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Save changes/i }),
    );

    await waitFor(() => {
      expect(updateUser).toHaveBeenCalledWith(
        "u-local",
        expect.objectContaining({
          username: "alice2",
          first_name: "Alice",
          last_name: "Anderson",
        }),
      );
    });
  });

  it("deletes a user via the delete dialog (keep profile)", async () => {
    renderPage();
    const cell = await screen.findByText("alice");
    const row = cell.closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete user" }),
    );

    await waitFor(() => {
      expect(deleteUser).toHaveBeenCalledWith(
        "u-local",
        expect.objectContaining({ person_action: "keep" }),
      );
    });
  });

  it("prompts to link or create when a People record matches the name", async () => {
    getPersonCandidates.mockResolvedValue([
      { id: "p-match", full_name: "New Comer", company: "Acme", email: null },
    ]);
    renderPage();
    await screen.findByText("alice");
    fireEvent.click(screen.getByRole("button", { name: "Add user" }));

    fireEvent.change(screen.getByLabelText(/Username/i), {
      target: { value: "newcomer" },
    });
    fireEvent.change(screen.getByLabelText(/First name/i), {
      target: { value: "New" },
    });
    fireEvent.change(screen.getByLabelText(/Last name/i), {
      target: { value: "Comer" },
    });
    fireEvent.change(screen.getByLabelText(/Initial password/i), {
      target: { value: "secret123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create user" }));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create new profile" }),
    );

    await waitFor(() => {
      expect(createUser).toHaveBeenCalledWith(
        expect.objectContaining({ create_new_person: true }),
      );
    });
  });

  it("renders Entra users read-only with a badge and no edit/delete", async () => {
    listUsers.mockResolvedValue([entraUser()]);
    mockAuth = { authEnabled: true, providers: ["local", "entra"] };
    renderPage();

    const cell = await screen.findByText("bob");
    const row = cell.closest("tr") as HTMLElement;
    expect(within(row).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(row).queryByRole("combobox")).toBeNull(); // no role <select>
    expect(within(row).getByText("Entra")).toBeInTheDocument();
    expect(within(row).getByText("Reader")).toBeInTheDocument();
  });

  it("lets an admin deactivate an Entra user for offboarding", async () => {
    listUsers.mockResolvedValue([entraUser()]);
    mockAuth = { authEnabled: true, providers: ["local", "entra"] };
    renderPage();

    const cell = await screen.findByText("bob");
    const row = cell.closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Deactivate" }));
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith("u-entra", { is_active: false }),
    );
  });

  it("offers Reset MFA only for a local user with MFA on", async () => {
    resetUserMfa.mockResolvedValue(localUser());
    listUsers.mockResolvedValue([
      localUser({ mfa_enabled: true }),
      localUser({ id: "u-2", username: "carol" }),
    ]);
    renderPage();

    const alice = (await screen.findByText("alice")).closest(
      "tr",
    ) as HTMLElement;
    const carol = screen.getByText("carol").closest("tr") as HTMLElement;
    expect(
      within(carol).queryByRole("button", { name: "Reset MFA" }),
    ).toBeNull();
    fireEvent.click(within(alice).getByRole("button", { name: "Reset MFA" }));
    const dialog = (await screen.findByText("Reset MFA for alice?")).closest(
      "dialog",
    ) as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset MFA" }));
    await waitFor(() => expect(resetUserMfa).toHaveBeenCalledWith("u-local"));
  });

  it("shows the Entra role mapping only when Entra is enabled", async () => {
    mockAuth = { authEnabled: true, providers: ["local", "entra"] };
    getEntraConfig.mockResolvedValue({
      enabled: true,
      app_role_values: ["admin", "writer"],
      groups: [{ role: "admin", group_id: "grp-admin" }],
    });
    renderPage();

    expect(await screen.findByText("Entra role mapping")).toBeInTheDocument();
    expect(await screen.findByText("grp-admin")).toBeInTheDocument();
  });

  it("lists the recognised app-role claim values", async () => {
    mockAuth = { authEnabled: true, providers: ["local", "entra"] };
    getEntraConfig.mockResolvedValue({
      enabled: true,
      app_role_values: ["admin", "writer"],
      groups: [],
    });
    renderPage();

    expect(await screen.findByText("App role claim value")).toBeInTheDocument();
    expect(await screen.findByText("writer")).toBeInTheDocument();
  });

  it("hides the Entra role mapping for local-only deployments", async () => {
    mockAuth = { authEnabled: true, providers: ["local"] };
    renderPage();
    await screen.findByText("alice");
    expect(screen.queryByText("Entra role mapping")).toBeNull();
    expect(getEntraConfig).not.toHaveBeenCalled();
  });

  it("does not offer public_reader as a create-user role", async () => {
    renderPage();
    await screen.findByText("alice");
    fireEvent.click(screen.getByRole("button", { name: "Add user" }));
    const roleSelect = screen.getByLabelText("Role") as HTMLSelectElement;
    const values = Array.from(roleSelect.options).map((o) => o.value);
    expect(values).toEqual(["reader", "writer", "admin"]);
    expect(values).not.toContain("public_reader");
  });
});

describe("UsersPage teams", () => {
  const teams = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `Team ${i}` }));

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth = { authEnabled: true, providers: ["local"] };
    getSetting.mockResolvedValue({ key: "x", value: "false" });
    getEntraConfig.mockResolvedValue({
      enabled: false,
      app_role_values: [],
      groups: [],
    });
  });

  it("shows up to three team chips and an overflow chip linking to the team filter", async () => {
    listUsers.mockResolvedValue([localUser({ teams: teams(5) })]);
    renderPage();
    const link = await screen.findByRole("link", { name: "Team 0" });
    expect(link.getAttribute("href")).toBe("/manage/teams?member=u-local");
    expect(screen.getByRole("link", { name: "Team 2" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Team 3" })).toBeNull();
    expect(screen.getByRole("link", { name: "+2" }).getAttribute("href")).toBe(
      "/manage/teams?member=u-local",
    );
  });

  it("filters by team and by no team", async () => {
    listUsers.mockResolvedValue([
      localUser({ teams: teams(1) }),
      entraUser({ teams: [] }),
    ]);
    renderPage();
    await screen.findByText("alice");
    const select = screen.getByLabelText("Filter by team");
    fireEvent.change(select, { target: { value: "t0" } });
    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.queryByText("bob")).toBeNull();
    fireEvent.change(select, { target: { value: "__none__" } });
    expect(screen.queryByText("alice")).toBeNull();
    expect(screen.getByText("bob")).toBeTruthy();
    fireEvent.change(select, { target: { value: "" } });
    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.getByText("bob")).toBeTruthy();
  });
});
