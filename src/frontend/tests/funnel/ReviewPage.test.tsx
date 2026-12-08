import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client";
import { reviewAttempt, reviewQuestion } from "./AssessmentFixtures";
import { authority } from "./DecisionFixtures";

const decisions = vi.hoisted(() => ({ getAttempt: vi.fn() }));
const api = vi.hoisted(() => ({ recordReview: vi.fn() }));
vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/assessments", () => api);

import { ReviewPage } from "../../src/funnel/ReviewPage";

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/projects/INN-0001/review/rev1"]}>
      <Routes>
        <Route
          path="/projects/:identifier/review/:attemptId"
          element={<ReviewPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const mineFlagged = reviewQuestion({ key: "m1", text: "Mine flagged" });
const otherFlagged = reviewQuestion({
  key: "o1",
  text: "Other flagged",
  reviewer: { authority_key: "legal", label: "Legal", team_name: "Legal team" },
});
const safeOne = reviewQuestion({
  key: "s1",
  text: "Safe one",
  evaluation: "safe",
  answer: false,
});

function attemptWithQuestions(overrides = {}) {
  return reviewAttempt({
    assessment: {
      flagged: [otherFlagged, mineFlagged],
      others: [safeOne],
      diff: [],
      previous_attempt_id: null,
    },
    ...overrides,
  });
}

describe("ReviewPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the header, the ask and the clock", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        review_mode: "window",
        due_at: "2099-12-07",
        authorities: [
          authority({
            key: "security",
            label: "Security",
            team: { id: "t", name: "Security team" },
          }),
        ],
      }),
    );
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Review: Pilot check" }),
    ).toBeVisible();
    expect(screen.getByText("Security team: review Pilot check")).toBeVisible();
    expect(screen.getByRole("timer")).toBeVisible();
    expect(screen.getByText("Security team: Waiting")).toBeVisible();
  });

  it("puts the flagged questions for my team first, others after, the rest collapsed", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    renderPage();
    const mine = await screen.findByRole("region", {
      name: "Flagged for your team",
    });
    expect(within(mine).getByText("Mine flagged")).toBeVisible();
    expect(within(mine).queryByText("Other flagged")).toBeNull();
    const others = screen.getByRole("region", {
      name: "Flagged for other teams",
    });
    expect(within(others).getByText("Other flagged")).toBeVisible();
    const order = screen
      .getAllByText(/Mine flagged|Other flagged|Safe one/)
      .map((e) => e.textContent);
    expect(order).toEqual(["Mine flagged", "Other flagged", "Safe one"]);
    expect(screen.getByText("Safe one").closest("details")).not.toHaveAttribute(
      "open",
    );
  });

  it("marks changed answers with the previous value", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        assessment: {
          flagged: [mineFlagged],
          others: [],
          diff: [
            {
              questionnaire_key: "sec",
              question_key: "m1",
              text: "Mine flagged",
              before: false,
              after: true,
            },
          ],
          previous_attempt_id: "old",
        },
      }),
    );
    renderPage();
    expect(
      await screen.findByText("Changed since the previous submission (1)"),
    ).toBeVisible();
    expect(screen.getByText("Changed")).toBeVisible();
    expect(screen.getByText("Previously: No")).toBeVisible();
  });

  async function chooseAndSend(result: RegExp) {
    fireEvent.click(await screen.findByRole("radio", { name: result }));
  }

  it("approves without extra fields", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    api.recordReview.mockResolvedValue(
      attemptWithQuestions({ can_review: false, can_decide: false }),
    );
    renderPage();
    await chooseAndSend(/^Approve$/);
    fireEvent.click(screen.getByRole("button", { name: "Record review" }));
    await waitFor(() =>
      expect(api.recordReview).toHaveBeenCalledWith("rev1", {
        result: "approve",
        rationale: null,
        authority_key: "security",
      }),
    );
    expect(await screen.findByText("Your review was recorded.")).toBeVisible();
    expect(screen.queryByRole("form", { name: "Review" })).toBeNull();
  });

  it("needs conditions with text for approve with conditions", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    api.recordReview.mockResolvedValue(
      attemptWithQuestions({ can_review: false }),
    );
    renderPage();
    await chooseAndSend(/Approve with conditions/);
    const send = screen.getByRole("button", { name: "Record review" });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Condition 1"), {
      target: { value: "Run a pen test" },
    });
    fireEvent.change(screen.getByLabelText("Owner of condition 1"), {
      target: { value: "Sam" },
    });
    fireEvent.change(screen.getByLabelText("Due date of condition 1"), {
      target: { value: "2026-12-20" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.recordReview).toHaveBeenCalledWith(
        "rev1",
        expect.objectContaining({
          result: "approve_with_conditions",
          conditions: [
            {
              text: "Run a pen test",
              owner_name: "Sam",
              due_date: "2026-12-20",
            },
          ],
        }),
      ),
    );
  });

  it("requires a reason to reject", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    api.recordReview.mockResolvedValue(
      attemptWithQuestions({ can_review: false }),
    );
    renderPage();
    await chooseAndSend(/^Reject$/);
    const send = screen.getByRole("button", { name: "Record review" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason (required)"), {
      target: { value: "Unsafe storage" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.recordReview).toHaveBeenCalledWith(
        "rev1",
        expect.objectContaining({
          result: "reject",
          rationale: "Unsafe storage",
        }),
      ),
    );
  });

  it("requires a question for more information and explains the pause", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    api.recordReview.mockResolvedValue(
      attemptWithQuestions({ can_review: false }),
    );
    renderPage();
    await chooseAndSend(/More information needed/);
    const send = screen.getByRole("button", { name: "Record review" });
    expect(send).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText("Your question for the team (required)"),
      {
        target: { value: "Where is the data stored?" },
      },
    );
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.recordReview).toHaveBeenCalledWith(
        "rev1",
        expect.objectContaining({
          result: "more_info",
          rationale: "Where is the data stored?",
        }),
      ),
    );
  });

  it("explains that more information pauses the clock in an objection window", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({ review_mode: "window", due_at: "2099-12-07" }),
    );
    renderPage();
    expect(
      await screen.findByRole("radio", { name: /No objection$/ }),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: /Object/ })).toBeVisible();
    expect(
      screen.getByText("Pauses the objection clock until the team replies."),
    ).toBeVisible();
    expect(screen.queryByRole("radio", { name: /^Approve$/ })).toBeNull();
  });

  it("asks who it is recorded for on behalf", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        review_as: [{ authority_key: "security", mode: "on_behalf" }],
      }),
    );
    renderPage();
    await chooseAndSend(/^Approve$/);
    expect(
      screen.getByRole("button", { name: "Record review" }),
    ).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText("Recorded on behalf of (required)"),
      {
        target: { value: "Security lead" },
      },
    );
    expect(screen.getByRole("button", { name: "Record review" })).toBeEnabled();
  });

  it("shows the reason instead of the form for an excluded reviewer", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        can_review: false,
        can_decide: false,
        review_as: [],
        decide_as: [],
        excluded_reason: "You edit this project",
      }),
    );
    renderPage();
    expect(await screen.findByText("You edit this project")).toBeVisible();
    expect(screen.queryByRole("form", { name: "Review" })).toBeNull();
  });

  it("reloads and shows the message on a conflict", async () => {
    decisions.getAttempt.mockResolvedValue(attemptWithQuestions());
    api.recordReview.mockRejectedValue(
      new ApiError(409, "Conflict", {
        detail: "Already decided by Mira on 1 Dec",
      }),
    );
    renderPage();
    await chooseAndSend(/^Approve$/);
    fireEvent.click(screen.getByRole("button", { name: "Record review" }));
    expect(
      await screen.findByText("Already decided by Mira on 1 Dec"),
    ).toBeVisible();
    await waitFor(() => expect(decisions.getAttempt).toHaveBeenCalledTimes(2));
  });

  it("words a late objection without the regular description", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        status: "decided",
        can_review: false,
        can_decide: false,
        can_object_late: true,
        attempt_no: 2,
        submitted_by_name: "Sam Submitter",
        submitted_at: "2026-12-03T09:00:00Z",
      }),
    );
    renderPage();
    expect(
      await screen.findByText(
        "This checkpoint has already passed. You can still object: the project keeps going, and the team gets an action to resolve your point.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("The checkpoint does not pass and the team revises."),
    ).toBeNull();
    expect(screen.getByRole("radio", { name: "Object" })).toBeChecked();
    expect(
      screen.getByText(
        /Second submission\. Submitted by Sam Submitter on 3 Dec 2026/,
      ),
    ).toBeVisible();
  });

  it("names the owning team on each flagged card and hides the number of a first submission", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({ attempt_no: 1 }),
    );
    renderPage();
    const others = await screen.findByRole("region", {
      name: "Flagged for other teams",
    });
    expect(within(others).getByText("Legal team")).toBeVisible();
    expect(screen.queryByText(/submission/i)).toBeNull();
  });

  it("draws the objection window as elapsed and remaining days", async () => {
    decisions.getAttempt.mockResolvedValue(
      attemptWithQuestions({
        review_mode: "window",
        submitted_at: "2026-12-01T09:00:00Z",
        due_at: "2099-12-07",
      }),
    );
    renderPage();
    expect(
      await screen.findByRole("img", {
        name: /working days of the objection window/,
      }),
    ).toBeInTheDocument();
  });
});
