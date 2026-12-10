import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  authority,
  checkpointAttempt,
  openCheckpoint,
} from "./DecisionFixtures";
import {
  boardCheckpoint,
  editorPermissions,
  makeDetail,
  readerPermissions,
  teamCheckpoint,
} from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  advanceProject: vi.fn(),
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  resumeProject: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/decisions", () => ({
  submitCheckpoint: vi.fn(),
  withdrawSubmission: vi.fn(),
  getAttemptEmail: vi.fn(),
}));

import {
  IDLE_TEXT,
  NextStepCard,
  nextStepFor,
} from "../../src/funnel/NextStepCard";
import type {
  CheckpointView,
  ProjectDetail,
} from "../../src/funnel/projectTypes";

const base = makeDetail();
const NOW = new Date(2026, 11, 7, 9, 0, 0);

function withCheckpoint(
  checkpoint: CheckpointView,
  overrides: Partial<ProjectDetail> = {},
  stepsDone = true,
): ProjectDetail {
  return makeDetail({
    current_phase: {
      ...base.current_phase,
      steps: base.current_phase.steps.map((s) => ({ ...s, done: stepsDone })),
      checkpoints: [checkpoint],
    },
    next_checkpoint: checkpoint,
    ...overrides,
  });
}

describe("nextStepFor", () => {
  it("asks the team to finish open steps first", () => {
    const next = nextStepFor(base, NOW);
    expect(next.text).toBe(
      "Your team: finish 1 step, then record the result of Pilot review.",
    );
    expect(next.action?.kind).toBe("steps");
  });

  it("tells a reader who is working on the steps", () => {
    const next = nextStepFor(
      makeDetail({ permissions: readerPermissions }),
      NOW,
    );
    expect(next.text).toBe(
      "The project team has 1 step still to do before Pilot review.",
    );
    expect(next.action).toBeNull();
    expect(next.idle).toBe(true);
  });

  it("lets the team record its own check once the steps are done", () => {
    const next = nextStepFor(withCheckpoint(teamCheckpoint), NOW);
    expect(next.text).toBe(
      "Your team checks this itself: record the result of Pilot review.",
    );
    expect(next.action).toMatchObject({
      kind: "record",
      label: "Record the result",
    });
  });

  it("offers to submit to the named decision-maker", () => {
    const owner = authority({
      key: "owner",
      label: "Business owner",
      kind: "role",
      team: null,
      role_holders: [{ name: "Ada Owner", has_account: true }],
    });
    const next = nextStepFor(
      withCheckpoint({
        ...boardCheckpoint,
        can_submit: true,
        deciders: [owner],
      }),
      NOW,
    );
    expect(next.text).toBe(
      "Ready to submit Board decision to Business owner (Ada Owner).",
    );
    expect(next.action?.kind).toBe("submit");
  });

  it("names who decides and when it was submitted while waiting", () => {
    const next = nextStepFor(
      withCheckpoint(openCheckpoint({ can_decide: false })),
      NOW,
    );
    expect(next.text).toBe(
      "Waiting for Decision board to decide on Board decision.",
    );
    expect(next.meta).toContain("Submitted 1 Dec 2026 by Sam Submitter");
    expect(next.action).toBeNull();
    expect(next.idle).toBe(true);
  });

  it("asks a decision-maker for their decision", () => {
    const next = nextStepFor(withCheckpoint(openCheckpoint()), NOW);
    expect(next.text).toBe("Board decision is waiting for your decision.");
    expect(next.action).toMatchObject({ kind: "decide", label: "Decide now" });
  });

  it("counts working days left in an objection window", () => {
    const attempt = checkpointAttempt({
      review_mode: "window",
      due_at: "2026-12-11",
      can_review: false,
    });
    const next = nextStepFor(
      withCheckpoint(
        openCheckpoint({ open_attempt: attempt, can_decide: false }),
      ),
      NOW,
    );
    expect(next.text).toBe(
      "Board decision passes on 11 Dec 2026 unless Decision board objects.",
    );
    expect(next.meta).toContain("4 working days left in the objection window.");
  });

  it("sends a reviewer to the review", () => {
    const attempt = checkpointAttempt({
      review_mode: "decide",
      can_review: true,
    });
    const next = nextStepFor(
      withCheckpoint(openCheckpoint({ open_attempt: attempt })),
      NOW,
    );
    expect(next.action).toMatchObject({ kind: "review", attemptId: "att1" });
  });

  it("asks the team to answer when more information is asked", () => {
    const attempt = checkpointAttempt({
      review_mode: "decide",
      can_review: false,
      authorities: [authority({ status: "more_info" })],
    });
    const next = nextStepFor(
      withCheckpoint(
        openCheckpoint({
          open_attempt: attempt,
          can_decide: false,
          can_reply: true,
        }),
      ),
      NOW,
    );
    expect(next.text).toBe(
      "Decision board asked for more information about Board decision.",
    );
    expect(next.action).toMatchObject({
      kind: "reply",
      label: "Answer the question",
    });
  });

  it("continues a draft self-assessment and revises after a fail", () => {
    const assessed: CheckpointView = {
      ...teamCheckpoint,
      rule: "auto_if_safe",
      form: { fields: [], deliverables: [], questionnaires: ["q"] },
      assessment: {
        attempt_id: "a",
        status: "draft",
        answered: 3,
        total: 10,
        flagged: 0,
        missing: 7,
        can_edit: true,
      },
    };
    const draft = nextStepFor(withCheckpoint(assessed), NOW);
    expect(draft.action?.label).toBe("Continue the self-assessment");
    expect(draft.meta).toEqual(["3 of 10 questions answered"]);
    const failed = nextStepFor(
      withCheckpoint({ ...assessed, state: "not_passed", assessment: null }),
      NOW,
    );
    expect(failed.action?.label).toBe("Revise and resubmit");
    expect(failed.tone).toBe("warning");
  });

  it("covers on hold, stopped, completed and archived", () => {
    const held = nextStepFor(
      makeDetail({
        status: "on_hold",
        status_reason: "Waiting for budget",
        permissions: { ...editorPermissions, can_resume: true },
      }),
      NOW,
    );
    expect(held.text).toBe("On hold: Waiting for budget");
    expect(held.action?.kind).toBe("resume");
    const stopped = nextStepFor(
      makeDetail({
        status: "stopped",
        stop_reason: "No budget",
        lesson_learned: "Ask earlier",
      }),
      NOW,
    );
    expect(stopped.text).toBe("This project was stopped: No budget");
    expect(stopped.meta).toEqual(["Lesson learned: Ask earlier"]);
    expect(stopped.idle).toBe(false);
    const done = nextStepFor(
      makeDetail({ status: "completed", end_state_label: "In service" }),
      NOW,
    );
    expect(done.text).toBe("This project is completed: In service.");
    const archived = nextStepFor(
      makeDetail({ archived_at: "2026-12-01T00:00:00Z" }),
      NOW,
    );
    expect(archived.text).toBe("This project is archived and read-only.");
  });

  it("lets editors advance a phase without a checkpoint", () => {
    const phase = {
      ...base.current_phase,
      steps: [],
      checkpoints: [],
      phase_end_checkpoint_key: null,
      can_advance_without_checkpoint: true,
    };
    const editor = nextStepFor(
      makeDetail({ current_phase: phase, next_checkpoint: null }),
      NOW,
    );
    expect(editor.action).toMatchObject({
      kind: "advance",
      label: "Move to Scale",
    });
    const reader = nextStepFor(
      makeDetail({
        current_phase: phase,
        next_checkpoint: null,
        permissions: readerPermissions,
      }),
      NOW,
    );
    expect(reader.text).toBe(
      "This phase has no checkpoint. An editor moves the project to Scale when the work is done.",
    );
  });
});

describe("NextStepCard", () => {
  const apply = vi.fn((p: Promise<unknown>) => p) as never;

  beforeEach(() => vi.clearAllMocks());

  function renderCard(detail: ProjectDetail) {
    return render(
      <MemoryRouter>
        <NextStepCard detail={detail} apply={apply} />
      </MemoryRouter>,
    );
  }

  it("says there is nothing to do and who is acting", () => {
    renderCard(withCheckpoint(openCheckpoint({ can_decide: false })));
    expect(screen.getByRole("region", { name: "Next step" })).toBeVisible();
    expect(screen.getByText(IDLE_TEXT)).toBeVisible();
    expect(
      screen.getByText(
        "Waiting for Decision board to decide on Board decision.",
      ),
    ).toBeVisible();
  });

  it("links to the self-assessment and the review", () => {
    const assessed: CheckpointView = {
      ...teamCheckpoint,
      form: { fields: [], deliverables: [], questionnaires: ["q"] },
    };
    const { unmount } = renderCard(withCheckpoint(assessed));
    expect(
      screen.getByRole("link", { name: "Start the self-assessment" }),
    ).toHaveAttribute("href", "/projects/INN-0042/assess/pilot-review");
    unmount();
    renderCard(
      withCheckpoint(
        openCheckpoint({
          form: { fields: [], deliverables: [], questionnaires: ["q"] },
          open_attempt: checkpointAttempt({
            review_mode: "decide",
            can_review: true,
          }),
        }),
      ),
    );
    expect(
      screen.getByRole("link", { name: "Review the self-assessment" }),
    ).toHaveAttribute("href", "/projects/INN-0042/review/att1");
  });

  it("opens the submit dialog", () => {
    renderCard(withCheckpoint({ ...boardCheckpoint, can_submit: true }));
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare the submission" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("submits a bare objection window for review", () => {
    const bare: CheckpointView = {
      ...boardCheckpoint,
      rule: "objection_window",
      can_submit: true,
      deciders: [authority({ label: "Enterprise Architecture" })],
    };
    renderCard(withCheckpoint(bare));
    expect(
      screen.getByText(/submit Board decision for review by/i),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("calls the reviewer action a submission without questionnaire", () => {
    const step = nextStepFor(
      withCheckpoint(
        openCheckpoint({
          rule: "objection_window",
          open_attempt: checkpointAttempt({
            review_mode: "window",
            can_review: true,
          }),
        }),
      ),
      NOW,
    );
    expect(step.action?.label).toBe("Review the submission");
  });

  it("moves to the next phase without a checkpoint", async () => {
    funnel.advanceProject.mockResolvedValue(base);
    renderCard(
      makeDetail({
        current_phase: {
          ...base.current_phase,
          steps: [],
          checkpoints: [],
          phase_end_checkpoint_key: null,
          can_advance_without_checkpoint: true,
        },
        next_checkpoint: null,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Move to Scale" }));
    await waitFor(() =>
      expect(funnel.advanceProject).toHaveBeenCalledWith("INN-0042"),
    );
  });

  it("scrolls to the reply form of the open submission", () => {
    const target = document.createElement("div");
    target.id = "checkpoint-state-board";
    target.scrollIntoView = vi.fn();
    document.body.appendChild(target);
    renderCard(
      withCheckpoint(
        openCheckpoint({
          open_attempt: checkpointAttempt({
            review_mode: "decide",
            can_review: false,
            authorities: [authority({ status: "more_info" })],
          }),
          can_decide: false,
          can_reply: true,
        }),
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Answer the question" }),
    );
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(target);
    target.remove();
  });
});
