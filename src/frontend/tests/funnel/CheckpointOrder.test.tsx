import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import {
  boardCheckpoint,
  editorPermissions,
  makeDetail,
  readerPermissions,
  teamCheckpoint,
} from "./ProjectFixtures";
import { openCheckpoint } from "./DecisionFixtures";

vi.mock("../../src/api/funnel", () => ({
  advanceProject: vi.fn(),
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  resumeProject: vi.fn(),
  updateProjectStep: vi.fn(),
}));
vi.mock("../../src/api/decisions", () => ({
  submitCheckpoint: vi.fn(),
  withdrawSubmission: vi.fn(),
  getAttemptEmail: vi.fn(),
}));

import { nextStepFor } from "../../src/funnel/NextStepCard";
import { ProjectCheckpointDialog } from "../../src/funnel/ProjectCheckpointDialog";
import { ProjectDecideDialog } from "../../src/funnel/ProjectDecideDialog";
import { ProjectPhaseSection } from "../../src/funnel/ProjectPhaseSection";
import { ProjectSubmitDialog } from "../../src/funnel/ProjectSubmitDialog";
import type {
  CheckpointView,
  ProjectDetail,
} from "../../src/funnel/projectTypes";

const NOW = new Date(2026, 11, 7, 9, 0, 0);

const planApproval: CheckpointView = {
  ...boardCheckpoint,
  key: "pilot-plan-approval",
  label: "Pilot Plan approval",
  position: { after_step: "define-test-plan" },
  authorities: [{ key: "hub", label: "Innovation Hub", kind: "team" }],
  can_submit: true,
};

const stopOutcome = {
  key: "stop",
  label: "Stop",
  effect: "stop" as const,
  target_phase: null,
  end_state: "stopped",
  requires_rationale: false,
  allows_conditions: false,
  sets_path: null,
};

const pilotCompleted: CheckpointView = {
  ...teamCheckpoint,
  key: "pilot-completed",
  label: "Pilot completed",
  outcomes: [...teamCheckpoint.outcomes, stopOutcome],
  blocked_by: [{ key: "pilot-plan-approval", label: "Pilot Plan approval" }],
};

const theGate: CheckpointView = {
  ...boardCheckpoint,
  key: "the-gate",
  label: "The Gate",
  can_submit: false,
  blocked_by: [{ key: "pilot-plan-approval", label: "Pilot Plan approval" }],
};

function detailWith(
  checkpoints: CheckpointView[],
  next: CheckpointView | null,
  overrides: Partial<ProjectDetail> = {},
): ProjectDetail {
  const base = makeDetail(overrides);
  return {
    ...base,
    current_phase: {
      ...base.current_phase,
      steps: base.current_phase.steps.map((s) => ({ ...s, done: true })),
      checkpoints,
    },
    next_checkpoint: next,
  };
}

function renderPhase(detail: ProjectDetail) {
  return render(
    <MemoryRouter>
      <ProjectPhaseSection detail={detail} apply={vi.fn()} />
    </MemoryRouter>,
  );
}

describe("a phase-end checkpoint that waits for an earlier one", () => {
  it("shows what it waits for on the card", () => {
    renderPhase(detailWith([planApproval, pilotCompleted], planApproval));
    expect(screen.getByText("Waits for: Pilot Plan approval")).toBeVisible();
  });

  it("does not offer Submit while blocked", () => {
    renderPhase(detailWith([planApproval, theGate], planApproval));
    const gate = document.getElementById("checkpoint-the-gate")!;
    expect(
      within(gate).getByText("Waits for: Pilot Plan approval"),
    ).toBeVisible();
    expect(
      within(gate).queryByRole("button", { name: "Submit for decision" }),
    ).toBeNull();
    const plan = document.getElementById("checkpoint-pilot-plan-approval")!;
    expect(
      within(plan).getByRole("button", { name: "Submit for decision" }),
    ).toBeVisible();
  });

  it("refuses to submit in the dialog while blocked", () => {
    render(
      <MemoryRouter>
        <ProjectSubmitDialog
          open
          detail={detailWith([theGate], theGate)}
          checkpoint={theGate}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Recommendation/), {
      target: { value: "Go" },
    });
    expect(
      screen.getByText(/Waits for: Pilot Plan approval\. You can submit once/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Submit for decision" }),
    ).toBeDisabled();
  });

  it("disables the outcomes that move on and keeps hold and stop", () => {
    const detail = detailWith([planApproval, pilotCompleted], planApproval);
    render(
      <MemoryRouter>
        <ProjectCheckpointDialog
          open
          detail={detail}
          checkpoint={pilotCompleted}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("radio", { name: /Go/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Pause/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Stop/ })).toBeEnabled();
    expect(
      screen.getByText(
        /Waits for: Pilot Plan approval\. Outcomes that move the project on are available once Pilot Plan approval has passed; you can still hold or stop\./,
      ),
    ).toBeVisible();
  });

  it("shows a refusal from the server in the record form", async () => {
    const { ApiError } = await import("../../src/api/client");
    const onSubmit = vi.fn().mockRejectedValue(
      new ApiError(409, "conflict", {
        detail:
          "Pilot completed cannot go ahead yet: Pilot Plan approval has not passed",
      }),
    );
    const free = { ...pilotCompleted, blocked_by: [] };
    render(
      <MemoryRouter>
        <ProjectCheckpointDialog
          open
          detail={detailWith([free], free)}
          checkpoint={free}
          onSubmit={onSubmit}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Pause/ }));
    fireEvent.click(screen.getByRole("button", { name: "Record result" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Pilot completed cannot go ahead yet: Pilot Plan approval has not passed",
    );
  });

  it("disables moving on in the decision form of an open submission", () => {
    const open: CheckpointView = {
      ...openCheckpoint(),
      outcomes: [...teamCheckpoint.outcomes, stopOutcome],
      blocked_by: [
        { key: "pilot-plan-approval", label: "Pilot Plan approval" },
      ],
    };
    render(
      <MemoryRouter>
        <ProjectDecideDialog
          open
          detail={detailWith([open], open)}
          checkpoint={open}
          onSubmit={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("radio", { name: /Go/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Pause/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Stop/ })).toBeEnabled();
  });
});

describe("the next step around checkpoint order", () => {
  it("points at the blocking checkpoint instead of the phase end", () => {
    const next = nextStepFor(
      detailWith([planApproval, pilotCompleted], pilotCompleted),
      NOW,
    );
    expect(next.text).toBe(
      "Ready to submit Pilot Plan approval to Innovation Hub.",
    );
    expect(next.action).toMatchObject({
      kind: "submit",
      checkpoint: { key: "pilot-plan-approval" },
    });
  });

  it("waits for an open blocker rather than asking to record the phase end", () => {
    const waiting: CheckpointView = {
      ...planApproval,
      ...openCheckpoint({ can_decide: false }),
      key: "pilot-plan-approval",
      label: "Pilot Plan approval",
      position: { after_step: "define-test-plan" },
    };
    const next = nextStepFor(
      detailWith([waiting, pilotCompleted], pilotCompleted),
      NOW,
    );
    expect(next.text).toMatch(/to decide on Pilot Plan approval\.$/);
    expect(next.action).toBeNull();
  });

  it("never presents an optional checkpoint as the next step", () => {
    const optional: CheckpointView = {
      ...planApproval,
      key: "hub-poc",
      label: "Hub approval of the PoC proposal",
      required: false,
    };
    const gate: CheckpointView = { ...theGate, blocked_by: [] };
    const next = nextStepFor(
      detailWith([optional, gate], optional, {
        permissions: readerPermissions,
      }),
      NOW,
    );
    expect(next.text).toBe(
      "The project team submits The Gate to Decision board next.",
    );
    expect(next.text).not.toMatch(/Hub approval/);
  });

  it("still lets an editor submit the optional checkpoint on its card", () => {
    const optional: CheckpointView = {
      ...planApproval,
      key: "hub-poc",
      label: "Hub approval of the PoC proposal",
      required: false,
    };
    const gate: CheckpointView = {
      ...theGate,
      can_submit: true,
      blocked_by: [],
    };
    renderPhase(
      detailWith([optional, gate], gate, { permissions: editorPermissions }),
    );
    const card = document.getElementById("checkpoint-hub-poc")!;
    expect(within(card).getByText("Optional")).toBeVisible();
    expect(
      within(card).queryByRole("button", { name: "Submit for decision" }),
    ).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "More" }));
    expect(
      within(card).getByRole("menuitem", { name: "Submit for decision" }),
    ).toBeVisible();
    expect(card).not.toHaveAttribute("data-current");
  });
});
