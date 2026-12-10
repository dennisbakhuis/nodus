import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/api/client";
import { assessmentView, question, questionnaire } from "./AssessmentFixtures";
import { makeDetail } from "./ProjectFixtures";

const api = vi.hoisted(() => ({
  getAssessment: vi.fn(),
  saveAssessment: vi.fn(),
  submitAssessment: vi.fn(),
}));
vi.mock("../../src/api/assessments", () => api);

import { AssessmentPage } from "../../src/funnel/AssessmentPage";

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/projects/INN-0042/assess/pilot-check"]}>
      <Routes>
        <Route
          path="/projects/:identifier/assess/:checkpointKey"
          element={<AssessmentPage />}
        />
        <Route path="/projects/:identifier" element={<div>project page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const flaggedQuestion = question({
  answer: true,
  evaluation: "flagged",
});

function twelve() {
  return assessmentView({
    attempt_id: "att1",
    status: "draft",
    questionnaires: [
      questionnaire(
        [
          flaggedQuestion,
          question({
            key: "q2",
            text: "Is the network isolated?",
            answer: true,
            evaluation: "safe",
            safe: true,
            reviewer: null,
          }),
        ],
        {
          intro: "Answer for the pilot environment.",
          sections: [{ key: "data", label: "Data", description: "" }],
        },
      ),
    ],
    answered: 2,
    total: 2,
    flagged: 1,
    missing: 0,
    missing_questions: [],
    would_send_to: [
      {
        authority_key: "security",
        label: "Security",
        team_name: "Security team",
      },
    ],
    outcome_preview: "window",
    wait_days: 5,
    can_submit: true,
  });
}

describe("AssessmentPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows breadcrumb, intro, progress and the live evaluation", async () => {
    api.getAssessment.mockResolvedValue(twelve());
    renderPage();
    expect(
      await screen.findByText("Answer for the pilot environment."),
    ).toBeVisible();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(crumbs).getByRole("link", { name: "Projects" }),
    ).toBeVisible();
    expect(
      within(crumbs).getByRole("link", { name: "INN-0042" }),
    ).toBeVisible();
    expect(within(crumbs).getByText("Self-assessment")).toBeVisible();
    expect(screen.getByText("2 of 2 answered")).toBeVisible();
    expect(screen.getByText("1 needs review")).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Answered questions" }),
    ).toHaveAttribute("aria-valuenow", "2");
    expect(screen.getByText(/Will be reviewed by Security team/)).toBeVisible();
    expect(screen.getByText("No review needed")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 1, name: "Pilot check" }),
    ).toBeVisible();
  });

  it("says when the answers come from another checkpoint and marks changes against it", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        prefilled: true,
        previous_checkpoint_key: "poc-check",
        previous_checkpoint_label: "PoC self-assessment",
        questionnaires: [
          questionnaire([
            question({
              answer: false,
              evaluation: "safe",
              previous_answer: true,
              changed: true,
            }),
          ]),
        ],
      }),
    );
    renderPage();
    expect(
      await screen.findByText(
        "Filled in from your PoC self-assessment. Nothing is sent until you submit.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Changed since the PoC self-assessment"),
    ).toBeVisible();
    expect(screen.queryByText("Changed since last time")).toBeNull();
  });

  it("keeps the old wording when the earlier answers are from the same checkpoint", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        prefilled: true,
        previous_checkpoint_key: "pilot-check",
        previous_checkpoint_label: "Pilot check",
        questionnaires: [
          questionnaire([
            question({ answer: false, previous_answer: true, changed: true }),
          ]),
        ],
      }),
    );
    renderPage();
    expect(
      await screen.findByText(
        "Filled in from your earlier answers. Nothing is sent until you submit.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Changed since last time")).toBeVisible();
  });

  it("says nothing about earlier answers when the form starts empty", async () => {
    api.getAssessment.mockResolvedValue(assessmentView());
    renderPage();
    await screen.findByText("Pilot check");
    expect(screen.queryByText(/Filled in from/)).toBeNull();
  });

  it("counts only required questions in the section list", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        answered: 1,
        total: 2,
        questionnaires: [
          questionnaire(
            [
              question({
                key: "a",
                section: "one",
                answer: true,
                evaluation: "safe",
                safe: true,
              }),
              question({
                key: "b",
                section: "one",
                required: false,
                answer: null,
                evaluation: "unanswered",
              }),
              question({
                key: "c",
                section: "two",
                answer: null,
                evaluation: "missing",
              }),
            ],
            {
              sections: [
                { key: "one", label: "First", description: "" },
                { key: "two", label: "Second", description: "" },
              ],
            },
          ),
        ],
      }),
    );
    renderPage();
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    expect(within(rail).getByText("1/1")).toBeVisible();
    expect(within(rail).getByText("0/1")).toBeVisible();
    expect(screen.getByText("1 of 2 answered")).toBeVisible();
  });

  it("saves after a pause in typing and shows Saved", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({ questionnaires: [questionnaire([question()])] }),
    );
    api.saveAssessment.mockResolvedValue(
      assessmentView({
        status: "draft",
        answered: 1,
        missing: 0,
        questionnaires: [
          questionnaire([question({ answer: false, evaluation: "safe" })]),
        ],
      }),
    );
    renderPage();
    await screen.findByRole("radio", { name: "Yes" });
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(api.saveAssessment).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    await waitFor(() => expect(api.saveAssessment).toHaveBeenCalledTimes(1));
    expect(api.saveAssessment).toHaveBeenCalledWith("INN-0042", "pilot-check", {
      answers: { sec: { q1: false } },
    });
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(screen.getByRole("radio", { name: "No" })).toBeChecked();
  });

  it("shows an error with retry and keeps the typed answer", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        questionnaires: [
          questionnaire([
            question({ type: "text", text: "Describe the data" }),
          ]),
        ],
      }),
    );
    api.saveAssessment
      .mockRejectedValueOnce(
        new ApiError(500, "Server down", { detail: "Server down" }),
      )
      .mockResolvedValueOnce(twelve());
    renderPage();
    const input = await screen.findByLabelText("Describe the data");
    fireEvent.change(input, { target: { value: "Meter readings" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(
      await screen.findByText(/Could not save: Server down/),
    ).toBeVisible();
    expect(input).toHaveValue("Meter readings");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.saveAssessment).toHaveBeenCalledTimes(2));
    expect(api.saveAssessment).toHaveBeenLastCalledWith(
      "INN-0042",
      "pilot-check",
      { answers: { sec: { q1: "Meter readings" } } },
    );
    expect(await screen.findByText("Saved")).toBeVisible();
  });

  it("summarises a submission that goes to a team with the pass date", async () => {
    api.getAssessment.mockResolvedValue(twelve());
    renderPage();
    await screen.findByText("Does it process personal data?");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit self-assessment" }),
    );
    expect(
      await screen.findByText("Goes to: Security team (1 question)"),
    ).toBeVisible();
    expect(
      screen.getByText(/Will pass on .* unless a reviewer objects/),
    ).toBeVisible();
  });

  it("says a fully safe submission passes right away and submits", async () => {
    api.getAssessment.mockResolvedValue({
      ...twelve(),
      outcome_preview: "pass",
      would_send_to: [],
      flagged: 0,
    });
    api.submitAssessment.mockResolvedValue(makeDetail());
    renderPage();
    await screen.findByText("Does it process personal data?");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit self-assessment" }),
    );
    expect(
      await screen.findByText(
        "No answers need a review: this checkpoint passes right away.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and submit" }));
    expect(await screen.findByText("project page")).toBeVisible();
    expect(api.submitAssessment).toHaveBeenCalledWith(
      "INN-0042",
      "pilot-check",
      { recommendation: undefined },
    );
  });

  it("says each team must decide when the checkpoint needs decisions", async () => {
    api.getAssessment.mockResolvedValue({
      ...twelve(),
      outcome_preview: "decide",
    });
    renderPage();
    await screen.findByText("Does it process personal data?");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit self-assessment" }),
    );
    expect(
      await screen.findByText(
        /records a decision before this checkpoint passes/,
      ),
    ).toBeVisible();
  });

  it("blocks submitting while required answers are missing and links to them", async () => {
    api.getAssessment.mockResolvedValue(assessmentView());
    renderPage();
    await screen.findByRole("radio", { name: "Yes" });
    expect(
      screen.getByRole("button", { name: "Submit self-assessment" }),
    ).toBeDisabled();
    const list = screen.getByRole("region", { name: "Still to answer" });
    expect(
      within(list).getByRole("link", {
        name: "Does it process personal data?",
      }),
    ).toHaveAttribute("href", "#question-sec-q1");
  });

  it("lists the questions the server says are missing when submit is refused", async () => {
    api.getAssessment.mockResolvedValue(twelve());
    api.submitAssessment.mockRejectedValue(
      new ApiError(422, "Unprocessable", {
        detail: {
          message: "Answer every required question before submitting",
          missing: [
            {
              questionnaire_key: "sec",
              question_key: "q2",
              text: "Is the network isolated?",
            },
          ],
        },
      }),
    );
    renderPage();
    await screen.findByText("Does it process personal data?");
    fireEvent.click(
      screen.getByRole("button", { name: "Submit self-assessment" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm and submit" }),
    );
    expect(
      await screen.findByText(
        "Answer every required question before submitting",
      ),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Still to answer" })).getByRole(
        "link",
        { name: "Is the network isolated?" },
      ),
    ).toBeVisible();
  });

  it("marks answers that changed since the last attempt", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        previous_attempt_id: "old",
        questionnaires: [
          questionnaire([
            question({
              answer: true,
              evaluation: "flagged",
              changed: true,
              previous_answer: false,
            }),
          ]),
        ],
      }),
    );
    renderPage();
    expect(await screen.findByText("Changed since last time")).toBeVisible();
  });

  it("is read-only for a submitted attempt", async () => {
    api.getAssessment.mockResolvedValue({
      ...twelve(),
      status: "open",
      can_edit: false,
      can_submit: false,
    });
    renderPage();
    expect(await screen.findByText(/waiting for review/)).toBeVisible();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
    expect(
      screen.queryByRole("button", { name: "Submit self-assessment" }),
    ).toBeNull();
  });

  it("shows a section rail with counts and a flag, and the questionnaire help", async () => {
    api.getAssessment.mockResolvedValue(
      assessmentView({
        attempt_no: 2,
        flagged: 1,
        questionnaires: [
          questionnaire(
            [
              question({
                section: "data",
                answer: true,
                evaluation: "flagged",
              }),
              question({ key: "q2", section: "ops", answer: null }),
            ],
            {
              help: "Read the **guide** first.",
              sections: [
                { key: "data", label: "Data", description: "" },
                { key: "ops", label: "Operations", description: "" },
              ],
            },
          ),
        ],
      }),
    );
    renderPage();
    const rail = await screen.findByRole("navigation", { name: "Sections" });
    expect(within(rail).getByText("Data")).toBeVisible();
    expect(within(rail).getByText("1/1")).toBeVisible();
    expect(within(rail).getByText("0/1")).toBeVisible();
    expect(
      within(rail).getByRole("img", { name: "Has answers that need review" }),
    ).toBeVisible();
    expect(screen.getByText("guide")).toBeVisible();
    expect(screen.getByText(/This is your second submission/)).toBeVisible();
  });

  it("says nothing about the submission number for the first one", async () => {
    api.getAssessment.mockResolvedValue({ ...twelve(), attempt_no: 1 });
    renderPage();
    await screen.findByText("Answer for the pilot environment.");
    expect(screen.queryByText(/submission\./)).toBeNull();
  });
});
