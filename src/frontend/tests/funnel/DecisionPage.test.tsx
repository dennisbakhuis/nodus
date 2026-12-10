import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attemptView, openCheckpoint } from "./DecisionFixtures";
import { makeDetail, methodVersion, teamCheckpoint } from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
}));
const decisions = vi.hoisted(() => ({
  getDecisionAttempt: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/methods", () => ({
  getVersion: vi.fn().mockResolvedValue(methodVersion),
}));

import { ApiError } from "../../src/api/client";
import DecisionPage from "../../src/funnel/DecisionPage";
import { ProjectCheckpointDialog } from "../../src/funnel/ProjectCheckpointDialog";
import type {
  CheckpointView,
  DecisionAttemptView,
  ReadinessItem,
} from "../../src/funnel/projectTypes";

const lbc: ReadinessItem = {
  kind: "deliverable",
  key: "lbc",
  label: "Lean Business Case",
  present: false,
  reason: "form",
  phase_key: "demo",
  step_key: "build-demo",
  field_key: null,
};

function detailWith(checkpoint: CheckpointView) {
  const base = makeDetail();
  return {
    ...base,
    current_phase: { ...base.current_phase, checkpoints: [checkpoint] },
    next_checkpoint: checkpoint,
  };
}

function decisionView(
  overrides: Partial<DecisionAttemptView> = {},
): DecisionAttemptView {
  return {
    ...attemptView(),
    caller_role: "decider",
    decider_names: ["Decision board"],
    ...overrides,
  } as DecisionAttemptView;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/projects/INN-0042/decide/board"]}>
      <Routes>
        <Route
          path="/projects/:identifier/decide/:checkpointKey"
          element={<DecisionPage />}
        />
        <Route path="/projects/:identifier" element={<p>Project page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("DecisionPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    funnel.getProject.mockResolvedValue(detailWith(openCheckpoint()));
  });

  it("shows what is decided, by whom, the recommendation and the snapshot, then records and goes back", async () => {
    decisions.getDecisionAttempt.mockResolvedValue(
      decisionView({
        snapshot: {
          ...attemptView().snapshot!,
          fields: [
            {
              key: "division",
              label: "Division",
              value: "grid",
              display: "Grid Operations",
            },
          ],
        },
      }),
    );
    funnel.recordCheckpointDecision.mockResolvedValue(makeDetail());
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Decide: Board decision" }),
    ).toBeVisible();
    expect(screen.getByText("Decision board decides.")).toBeVisible();
    expect(screen.getByText("Go ahead with the pilot")).toBeVisible();
    expect(screen.getByText("Grid Operations")).toBeVisible();
    expect(screen.queryByText("grid")).toBeNull();
    expect(decisions.getDecisionAttempt).toHaveBeenCalledWith("att1");
    expect(screen.queryByLabelText(/Recorded on behalf of/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Go/));
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        expect.objectContaining({ outcome_key: "go", attempt_id: "att1" }),
      ),
    );
    expect(await screen.findByText("Project page")).toBeVisible();
  });

  it("prefills who an admin records for and shows what was not provided", async () => {
    funnel.getProject.mockResolvedValue(
      detailWith(
        openCheckpoint({
          decide_as: [{ authority_key: "board", mode: "admin_override" }],
        }),
      ),
    );
    decisions.getDecisionAttempt.mockResolvedValue(
      decisionView({
        caller_role: "admin",
        on_behalf_default: "Ada Owner",
        decide_as: [{ authority_key: "board", mode: "admin_override" }],
        missing_at_submission: [lbc],
      }),
    );
    funnel.recordCheckpointDecision.mockResolvedValue(makeDetail());
    renderPage();
    const behalf = await screen.findByLabelText(/Recorded on behalf of/);
    expect(behalf).toHaveValue("Ada Owner");
    expect(screen.getByText("Not provided: Lean Business Case")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Record the decision" }),
    ).toBeVisible();
    fireEvent.click(screen.getByLabelText(/Go/));
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        expect.objectContaining({ on_behalf: "Ada Owner" }),
      ),
    );
  });

  it("preselects from the criteria, asks a rationale to pass anyway and sends the ticks", async () => {
    decisions.getDecisionAttempt.mockResolvedValue(
      decisionView({
        rule: "team_records",
        criteria: [
          { key: "c1", label: "Business case agreed" },
          { key: "c2", label: "Budget found" },
        ],
        outcome_hint: { passing: "go", failing: "revise" },
      }),
    );
    funnel.recordCheckpointDecision.mockRejectedValue(
      new ApiError(422, "refused", {
        detail: "Budget found is not ticked: give a rationale",
      }),
    );
    renderPage();
    const go = await screen.findByRole("radio", { name: /Go/ });
    const revise = screen.getByRole("radio", { name: /Revise/ });
    expect(revise).toBeChecked();
    fireEvent.click(screen.getByLabelText("Business case agreed"));
    fireEvent.click(screen.getByLabelText("Budget found"));
    expect(go).toBeChecked();
    expect(screen.getByLabelText("Rationale")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Budget found"));
    fireEvent.click(go);
    const submit = screen.getByRole("button", { name: "Record decision" });
    expect(screen.getByLabelText("Rationale (required)")).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rationale (required)"), {
      target: { value: "Budget is promised" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        expect.objectContaining({
          outcome_key: "go",
          criteria_ticked: ["c1"],
          rationale: "Budget is promised",
        }),
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Budget found is not ticked: give a rationale",
    );
  });

  it("asks no rationale for unticked criteria on a checkpoint the deciders decide", async () => {
    decisions.getDecisionAttempt.mockResolvedValue(
      decisionView({
        rule: "authority_decides",
        criteria: [
          { key: "c1", label: "Business case agreed" },
          { key: "c2", label: "Budget found" },
        ],
        outcome_hint: { passing: "go", failing: "revise" },
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByLabelText("Business case agreed"));
    fireEvent.click(screen.getByRole("radio", { name: /Go/ }));
    expect(screen.getByLabelText("Rationale")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Record decision" }),
    ).toBeEnabled();
  });

  it("names who decided on a 409 and reloads", async () => {
    decisions.getDecisionAttempt.mockResolvedValue(decisionView());
    funnel.recordCheckpointDecision.mockRejectedValue(
      new ApiError(409, "conflict", {
        detail: "Decision board already decided: Go by Mira Member",
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("radio", { name: /Go/ }));
    funnel.getProject.mockResolvedValue(
      detailWith({ ...openCheckpoint(), state: "passed", open_attempt: null }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    expect(
      await screen.findByText(/Board decision has no open submission/),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Decision board already decided: Go by Mira Member",
    );
    expect(funnel.getProject).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Project page")).toBeNull();
  });

  it("says so and links back when nothing is open", async () => {
    funnel.getProject.mockResolvedValue(
      detailWith({ ...openCheckpoint(), state: "passed", open_attempt: null }),
    );
    renderPage();
    expect(
      await screen.findByText(/Board decision has no open submission/),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Back to the project" }),
    ).toHaveAttribute("href", "/projects/INN-0042");
    expect(decisions.getDecisionAttempt).not.toHaveBeenCalled();
  });

  it("explains why someone cannot decide", async () => {
    decisions.getDecisionAttempt.mockResolvedValue(
      decisionView({
        can_decide: false,
        decide_as: [],
        caller_role: "none",
        excluded_reason: "You edit this project, so you cannot decide it.",
      }),
    );
    renderPage();
    expect(
      await screen.findByText(
        "You edit this project, so you cannot decide it.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Record decision" }),
    ).toBeNull();
  });
});

describe("ProjectCheckpointDialog with criteria", () => {
  it("preselects the failing outcome until every criterion is ticked", async () => {
    const checkpoint: CheckpointView = {
      ...teamCheckpoint,
      outcome_hint: { passing: "go", failing: "pause" },
      readiness: {
        ready: false,
        steps_open: 0,
        item_count: 1,
        missing_count: 1,
        items: [lbc],
        missing: [lbc],
      },
    };
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <ProjectCheckpointDialog
          open
          detail={detailWith(checkpoint)}
          checkpoint={checkpoint}
          onSubmit={onSubmit}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Not provided: Lean Business Case")).toBeVisible();
    expect(screen.getByRole("radio", { name: /Pause/ })).toBeChecked();
    fireEvent.click(screen.getByLabelText("Business case agreed"));
    expect(screen.getByRole("radio", { name: /Go/ })).toBeChecked();
    fireEvent.change(screen.getByLabelText("Rationale (required)"), {
      target: { value: "Fine" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record result" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      outcome_key: "go",
      criteria_ticked: ["c1"],
    });
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty("attempt_id");
  });
});
