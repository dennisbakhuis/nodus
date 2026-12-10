import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attemptView, baseDecision, sessionDetail } from "./DecisionFixtures";
import { project } from "./FunnelPageFixtures";
import { makeDetail } from "./ProjectFixtures";

const decisions = vi.hoisted(() => ({
  getSession: vi.fn(),
  closeSession: vi.fn(),
}));
const funnel = vi.hoisted(() => ({
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
}));

vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/funnel", () => funnel);

import DecisionSessionPage, {
  sessionSummaryText,
} from "../../src/funnel/DecisionSessionPage";

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/projects/sessions/s1"]}>
      <Routes>
        <Route
          path="/projects/sessions/:id"
          element={<DecisionSessionPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const first = attemptView({ id: "a1" });
const second = attemptView({
  id: "a2",
  project: project({ id: "p2", identifier: "INN-0002", title: "Beta" }),
  paired_with: ["INN-0001"],
});
const decidedSecond = {
  ...second,
  status: "decided" as const,
  decision: {
    ...baseDecision,
    outcome_label: "Go",
    rationale: "Strong case",
    vote_for: 3,
    vote_against: 1,
    veto: false,
  },
};

describe("DecisionSessionPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    decisions.getSession.mockResolvedValue(sessionDetail([first, second]));
    funnel.getProject.mockResolvedValue(makeDetail());
  });

  it("shows the agenda, the first item and the progress", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Grid digital twin" }),
    ).toBeVisible();
    expect(screen.getByText("0 of 2 decided")).toBeVisible();
    const agenda = screen.getByRole("list", { name: "Agenda" });
    expect(within(agenda).getAllByRole("button")).toHaveLength(2);
    expect(screen.getByText("Go ahead with the pilot")).toBeVisible();
  });

  it("records with the session id and moves to the next item", async () => {
    funnel.recordCheckpointDecision.mockResolvedValue(makeDetail());
    decisions.getSession
      .mockResolvedValueOnce(sessionDetail([first, second]))
      .mockResolvedValue(
        sessionDetail(
          [
            {
              ...first,
              status: "decided",
              decision: decidedSecond.decision,
            },
            second,
          ],
          { decided_count: 1 },
        ),
      );
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    fireEvent.click(screen.getByLabelText(/Go/));
    fireEvent.click(screen.getByRole("button", { name: "Record and next" }));
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0001",
        "board",
        expect.objectContaining({
          outcome_key: "go",
          session_id: "s1",
          attempt_id: "a1",
        }),
      ),
    );
    expect(await screen.findByRole("heading", { name: "Beta" })).toBeVisible();
    expect(screen.getByText("1 of 2 decided")).toBeVisible();
  });

  it("shows a choice field by its label in the evidence", async () => {
    const withChoice = attemptView({
      id: "a1",
      snapshot: {
        ...first.snapshot!,
        fields: [
          {
            key: "division",
            label: "Division",
            value: "grid",
            display: "Grid Operations",
          } as NonNullable<typeof first.snapshot>["fields"][number],
        ],
      },
    });
    decisions.getSession.mockResolvedValue(sessionDetail([withChoice, second]));
    renderPage();
    const fields = await screen.findByRole("definition");
    expect(fields).toHaveTextContent("Grid Operations");
    expect(screen.queryByText("grid")).toBeNull();
  });

  it("skips an item without recording", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByRole("heading", { name: "Beta" })).toBeVisible();
    expect(funnel.recordCheckpointDecision).not.toHaveBeenCalled();
    expect(screen.getByText("Skipped")).toBeVisible();
  });

  it("moves with the arrow keys and J K, but not while typing", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByRole("heading", { name: "Beta" })).toBeVisible();
    fireEvent.keyDown(window, { key: "k" });
    expect(
      await screen.findByRole("heading", { name: "Grid digital twin" }),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Rationale/), {
      target: { value: "x" },
    });
    fireEvent.keyDown(screen.getByLabelText(/Rationale/), { key: "j" });
    expect(
      screen.getByRole("heading", { name: "Grid digital twin" }),
    ).toBeVisible();
  });

  it("shows the result of a decided item in the agenda and read-only", async () => {
    decisions.getSession.mockResolvedValue(
      sessionDetail([first, decidedSecond]),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    expect(screen.getByText("1 of 2 decided")).toBeVisible();
    const agenda = screen.getByRole("list", { name: "Agenda" });
    expect(within(agenda).getByText("Go")).toBeVisible();
  });

  it("closes the session with a copyable summary", async () => {
    const detail = sessionDetail([first, decidedSecond]);
    decisions.getSession.mockResolvedValue(detail);
    decisions.closeSession.mockResolvedValue({
      ...detail,
      closed_at: "2026-12-04T12:00:00Z",
    });
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    const dialog = await screen.findByRole("dialog");
    const summary = within(dialog).getByLabelText("Summary of outcomes");
    expect(summary).toHaveTextContent("INN-0002 Beta, Board decision: Go");
    expect(summary).toHaveTextContent("not decided");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Copy summary" }),
    );
    await act(async () => undefined);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      sessionSummaryText(detail),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm close" }),
    );
    await waitFor(() =>
      expect(decisions.closeSession).toHaveBeenCalledWith("s1"),
    );
  });

  it("shows an error when the session is missing", async () => {
    const { ApiError } = await import("../../src/api/client");
    decisions.getSession.mockRejectedValue(new ApiError(404, "nope"));
    renderPage();
    expect(
      await screen.findByText("This session was not found."),
    ).toBeVisible();
  });
});
