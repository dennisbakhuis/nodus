import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  attemptView,
  decisionSession,
  sessionDetail,
} from "./DecisionFixtures";
import { reviewAttempt } from "./AssessmentFixtures";
import { myWork, project } from "./FunnelPageFixtures";

const decisions = vi.hoisted(() => ({
  listUpForDecision: vi.fn(),
  listSessions: vi.fn(),
  createSession: vi.fn(),
}));
const funnel = vi.hoisted(() => ({ getMyWork: vi.fn() }));
const teams = vi.hoisted(() => ({
  listMyTeams: vi.fn(),
  listTeams: vi.fn(),
}));
const auth = vi.hoisted(() => ({ isAdmin: false }));

vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/teams", () => teams);
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isAdmin: auth.isAdmin, isWriter: auth.isAdmin }),
}));

import { DecisionsView } from "../../src/funnel/DecisionsView";

function renderView() {
  return render(
    <MemoryRouter initialEntries={["/projects"]}>
      <Routes>
        <Route path="/projects" element={<DecisionsView />} />
        <Route
          path="/projects/sessions/:id"
          element={<div>Session page</div>}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const waiting = attemptView({ id: "a1" });
const excluded = attemptView({
  id: "a2",
  project: project({ id: "p2", identifier: "INN-0002", title: "Beta" }),
  can_decide: false,
  decide_as: [],
  excluded_reason: "You edit this project",
});
const submitted = attemptView({
  id: "a3",
  project: project({ id: "p3", identifier: "INN-0003", title: "Gamma" }),
  can_decide: false,
});

describe("DecisionsView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAdmin = false;
    decisions.listUpForDecision.mockImplementation((scope: string) =>
      Promise.resolve(
        scope === "all"
          ? { items: [waiting, excluded, submitted], total: 3 }
          : { items: [waiting, excluded], total: 2 },
      ),
    );
    decisions.listSessions.mockResolvedValue([
      decisionSession({
        id: "old",
        title: "Old meeting",
        held_on: "2026-11-01",
        closed_at: "2026-11-01T12:00:00Z",
      }),
      decisionSession({ id: "s1", title: "December board" }),
    ]);
    funnel.getMyWork.mockResolvedValue(myWork({ my_submissions: [submitted] }));
    teams.listMyTeams.mockResolvedValue([{ id: "t1", name: "Board team" }]);
    teams.listTeams.mockResolvedValue([{ id: "t1", name: "Board team" }]);
  });

  it("lists what waits for me, with the excluded note, and my submissions", async () => {
    renderView();
    const waitingSection = await screen.findByRole("region", {
      name: "Waiting for my decision",
    });
    expect(
      within(waitingSection).getByRole("link", { name: "Grid digital twin" }),
    ).toHaveAttribute("href", "/projects/INN-0001#checkpoint-board");
    expect(
      within(waitingSection).getByText(/Excluded: You edit this project/),
    ).toBeVisible();
    expect(
      within(waitingSection).getAllByText("Target 10 Dec 2026")[0],
    ).toBeVisible();

    const mine = screen.getByRole("region", { name: "My submissions" });
    expect(within(mine).getByText("Gamma")).toBeVisible();
    expect(within(mine).getByText(/Waiting for Decision board/)).toBeVisible();
  });

  it("lists the reviews waiting for me above the decisions, by due date", async () => {
    funnel.getMyWork.mockResolvedValue(
      myWork({
        reviews_waiting: [
          reviewAttempt({
            id: "late",
            due_at: "2026-12-20",
            project: project({
              id: "r2",
              identifier: "INN-0007",
              title: "Later",
            }),
          }),
          reviewAttempt({
            id: "soon",
            due_at: "2026-12-04",
            project: project({
              id: "r1",
              identifier: "INN-0006",
              title: "Sooner",
            }),
          }),
        ],
      }),
    );
    renderView();
    const reviews = await screen.findByRole("region", {
      name: "Reviews waiting for me",
    });
    expect(
      within(reviews)
        .getAllByRole("link", { name: /^(Sooner|Later)$/ })
        .map((l) => l.textContent),
    ).toEqual(["Sooner", "Later"]);
    const sections = screen
      .getAllByRole("region")
      .map((r) => r.getAttribute("aria-label"));
    expect(sections.indexOf("Reviews waiting for me")).toBeLessThan(
      sections.indexOf("Waiting for my decision"),
    );
  });

  it("shows all open decisions to admins only", async () => {
    renderView();
    await screen.findByRole("region", { name: "Waiting for my decision" });
    expect(
      screen.queryByRole("region", { name: "All open decisions" }),
    ).toBeNull();
    expect(decisions.listUpForDecision).not.toHaveBeenCalledWith("all");
  });

  it("shows all open decisions to admins", async () => {
    auth.isAdmin = true;
    renderView();
    const all = await screen.findByRole("region", {
      name: "All open decisions",
    });
    await waitFor(() =>
      expect(within(all).getByText("(3)")).toBeInTheDocument(),
    );
  });

  it("lists sessions with open ones first", async () => {
    renderView();
    const sessions = await screen.findByRole("region", { name: "Sessions" });
    const links = within(sessions).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "December board",
      "Old meeting",
    ]);
    expect(links[0]).toHaveAttribute("href", "/projects/sessions/s1");
    expect(within(sessions).getAllByText("Board team")).toHaveLength(2);
  });

  it("creates a session from the open submissions of the team", async () => {
    decisions.createSession.mockResolvedValue(sessionDetail([waiting]));
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "New session" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "January board" },
    });
    fireEvent.click(
      await within(dialog).findByLabelText(/INN-0001 Grid digital twin/),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create session" }),
    );
    await waitFor(() =>
      expect(decisions.createSession).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "January board",
          team_id: "t1",
          attempt_ids: ["a1"],
        }),
      ),
    );
    expect(await screen.findByText("Session page")).toBeVisible();
  });

  it("explains sessions in one sentence", async () => {
    renderView();
    expect(
      await screen.findByText(
        "A session is a meeting in which a board decides several projects in one go.",
      ),
    ).toBeVisible();
  });

  it("shows one empty state and hides the empty sections", async () => {
    decisions.listUpForDecision.mockResolvedValue({ items: [], total: 0 });
    funnel.getMyWork.mockResolvedValue(myWork());
    renderView();
    expect(
      await screen.findByText("Nothing is waiting for a decision."),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "My submissions" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Waiting for my decision" }),
    ).toBeNull();
  });

  it("hides New session for people without a team", async () => {
    teams.listMyTeams.mockResolvedValue([]);
    renderView();
    await screen.findByRole("region", { name: "Sessions" });
    expect(screen.queryByRole("button", { name: "New session" })).toBeNull();
  });
});
