import {
  render,
  screen,
  waitFor,
  within,
  fireEvent,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { TeamsPage } from "../../src/manage/TeamsPage";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import { ApiError } from "../../src/api/client";
import type { Team } from "../../src/api/teams";

const listTeams = vi.fn();
const createTeam = vi.fn();
const updateTeam = vi.fn();
const deleteTeam = vi.fn();
const setTeamMembers = vi.fn();
const searchTeamMemberOptions = vi.fn();

vi.mock("../../src/api/teams", () => ({
  listTeams: (...a: unknown[]) => listTeams(...a),
  createTeam: (...a: unknown[]) => createTeam(...a),
  updateTeam: (...a: unknown[]) => updateTeam(...a),
  deleteTeam: (...a: unknown[]) => deleteTeam(...a),
  setTeamMembers: (...a: unknown[]) => setTeamMembers(...a),
  searchTeamMemberOptions: (...a: unknown[]) => searchTeamMemberOptions(...a),
}));

const ann = { user_id: "u1", display_name: "Ann Ash", department: "Grid" };
const bob = { user_id: "u2", display_name: "Bob Birch", department: null };
const cy = { user_id: "u3", display_name: "Cy Cedar", department: "IT" };

function team(over: Partial<Team> = {}): Team {
  return {
    id: "t1",
    key: "decision-board",
    name: "Decision board",
    description: "Approves investments",
    members: [ann, bob],
    ...over,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <TeamsPage />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

describe("TeamsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listTeams.mockResolvedValue([team()]);
  });

  it("lists teams with member count and names", async () => {
    renderPage();
    const row = (await screen.findByText("Decision board")).closest("tr")!;
    expect(within(row).getByText("Approves investments")).toBeTruthy();
    expect(within(row).getByText("2")).toBeTruthy();
    expect(within(row).getByText("Ann Ash, Bob Birch")).toBeTruthy();
  });

  it("shows an empty state when there are no teams", async () => {
    listTeams.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/Teams group user accounts/)).toBeTruthy();
  });

  it("creates a team", async () => {
    createTeam.mockResolvedValue(
      team({ id: "t2", name: "Security", members: [] }),
    );
    renderPage();
    await screen.findByText("Decision board");
    fireEvent.click(screen.getByRole("button", { name: "New team" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Name/), {
      target: { value: "Security" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create team" }),
    );
    await waitFor(() =>
      expect(createTeam).toHaveBeenCalledWith({
        name: "Security",
        description: null,
      }),
    );
    expect(setTeamMembers).not.toHaveBeenCalled();
    await waitFor(() => expect(listTeams).toHaveBeenCalledTimes(2));
  });

  it("edits members: search, add, remove, save", async () => {
    searchTeamMemberOptions.mockResolvedValue([bob, cy]);
    updateTeam.mockResolvedValue(team());
    setTeamMembers.mockResolvedValue(team());
    renderPage();
    await screen.findByText("Decision board");
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Decision board" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Add member"), {
      target: { value: "c" },
    });
    await waitFor(() =>
      expect(searchTeamMemberOptions).toHaveBeenCalledWith("c"),
    );
    expect(
      within(dialog).queryByRole("button", { name: "Add Bob Birch" }),
    ).toBeNull();
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Add Cy Cedar" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove Ann Ash" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(setTeamMembers).toHaveBeenCalledWith("t1", ["u2", "u3"]),
    );
    expect(updateTeam).toHaveBeenCalledWith("t1", {
      name: "Decision board",
      description: "Approves investments",
    });
  });

  it("shows the server detail when delete is refused", async () => {
    deleteTeam.mockRejectedValue(
      new ApiError(409, "Conflict", { detail: "Team is still in use" }),
    );
    renderPage();
    await screen.findByText("Decision board");
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Decision board" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Team is still in use")).toBeTruthy();
    expect(deleteTeam).toHaveBeenCalledWith("t1");
  });
});

describe("TeamsPage finding members", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listTeams.mockResolvedValue([team()]);
  });

  it("searches by q after the debounce and shows a result line", async () => {
    renderPage();
    await screen.findByText("Decision board");
    listTeams.mockResolvedValue([team({ members: [ann] })]);
    fireEvent.change(screen.getByLabelText("Search teams"), {
      target: { value: "ash" },
    });
    await waitFor(() =>
      expect(listTeams).toHaveBeenLastCalledWith({
        q: "ash",
        member: undefined,
      }),
    );
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "1 team with a name or member matching ‘ash’",
    );
    expect(document.querySelector("mark")?.textContent).toBe("Ash");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() =>
      expect(listTeams).toHaveBeenLastCalledWith({
        q: undefined,
        member: undefined,
      }),
    );
  });

  it("shows a removable member chip from the URL", async () => {
    render(
      <MemoryRouter initialEntries={["/manage/teams?member=u2"]}>
        <ConfirmProvider>
          <TeamsPage />
        </ConfirmProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Teams of Bob Birch/)).toBeTruthy();
    expect(listTeams).toHaveBeenCalledWith({ q: undefined, member: "u2" });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove member filter" }),
    );
    await waitFor(() =>
      expect(listTeams).toHaveBeenLastCalledWith({
        q: undefined,
        member: undefined,
      }),
    );
    expect(screen.queryByText(/Teams of/)).toBeNull();
  });

  it("expands to show every member", async () => {
    const dan = { user_id: "u4", display_name: "Dan Dale", department: null };
    const eve = { user_id: "u5", display_name: "Eve Elm", department: null };
    listTeams.mockResolvedValue([team({ members: [ann, bob, cy, dan, eve] })]);
    renderPage();
    await screen.findByText("Decision board");
    expect(screen.queryByText(/Eve Elm/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Show all members of Decision board",
      }),
    );
    expect(screen.getByText(/Eve Elm/)).toBeTruthy();
    expect(screen.getByText(/Dan Dale/)).toBeTruthy();
  });
});
