import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { BoardCard } from "../../src/funnel/BoardCard";
import { openCheckpoint } from "./DecisionFixtures";
import { project } from "./FunnelPageFixtures";
import { makeDetail, teamCheckpoint } from "./ProjectFixtures";

vi.mock("../../src/api/decisions", () => ({}));
vi.mock("../../src/api/assessments", () => ({}));
vi.mock("../../src/api/funnel", () => ({}));

import { ProjectPhaseSection } from "../../src/funnel/ProjectPhaseSection";

const apply = vi.fn() as never;

function renderPhase(
  checkpoint: ReturnType<typeof openCheckpoint>,
  can_edit = true,
) {
  const base = makeDetail();
  const detail = makeDetail({
    permissions: {
      ...base.permissions,
      can_edit,
      can_record_team_checkpoints: true,
    },
    current_phase: { ...base.current_phase, checkpoints: [checkpoint] },
  });
  return render(
    <MemoryRouter>
      <ProjectPhaseSection detail={detail} apply={apply} />
    </MemoryRouter>,
  );
}

const assessed = {
  ...teamCheckpoint,
  key: "pilot-check",
  form: { fields: [], deliverables: [], questionnaires: ["sec"] },
};

describe("project page checkpoint with a self-assessment", () => {
  it("offers to start instead of recording a result", () => {
    renderPhase({
      ...assessed,
      assessment: {
        attempt_id: null,
        status: null,
        answered: 0,
        total: 12,
        flagged: 0,
        missing: 12,
        can_edit: true,
      },
    });
    expect(
      screen.getByRole("link", { name: "Start self-assessment" }),
    ).toHaveAttribute("href", "/projects/INN-0042/assess/pilot-check");
    expect(screen.queryByRole("button", { name: "Record result" })).toBeNull();
  });

  it("offers to continue with the number of answers", () => {
    renderPhase({
      ...assessed,
      assessment: {
        attempt_id: "a",
        status: "draft",
        answered: 7,
        total: 12,
        flagged: 1,
        missing: 5,
        can_edit: true,
      },
    });
    expect(
      screen.getByRole("link", {
        name: "Continue self-assessment (7 of 12 answered)",
      }),
    ).toBeVisible();
  });

  it("offers nothing to people who cannot edit", () => {
    renderPhase(
      {
        ...assessed,
        assessment: {
          attempt_id: null,
          status: null,
          answered: 0,
          total: 12,
          flagged: 0,
          missing: 12,
          can_edit: false,
        },
      },
      false,
    );
    expect(screen.queryByRole("link", { name: /self-assessment/ })).toBeNull();
  });

  it("keeps Record result for checkpoints without a self-assessment", () => {
    renderPhase({ ...teamCheckpoint });
    expect(screen.getByRole("button", { name: "Record result" })).toBeVisible();
  });

  it("links reviewers to the review page of an open review", () => {
    renderPhase(
      openCheckpoint({
        ...assessed,
        open_attempt: {
          ...openCheckpoint().open_attempt!,
          id: "rev9",
          review_mode: "decide",
          can_review: true,
        },
      }),
    );
    expect(
      screen.getByRole("link", { name: "Review this self-assessment" }),
    ).toHaveAttribute("href", "/projects/INN-0042/review/rev9");
    expect(
      screen.queryByRole("button", { name: "Record decision" }),
    ).toBeNull();
  });
});

describe("BoardCard waiting mark", () => {
  function card(
    open_attempt: NonNullable<ReturnType<typeof project>["open_attempt"]>,
  ) {
    render(
      <MemoryRouter>
        <BoardCard item={project({ open_attempt })} />
      </MemoryRouter>,
    );
  }
  const base = {
    id: "a",
    checkpoint_key: "pilot-check",
    checkpoint_label: "Pilot check",
    submitted_at: "2026-12-01T09:00:00Z",
    rule: "authority_decides" as const,
    working_days_left: null,
  };

  it("names who it awaits", () => {
    card({
      ...base,
      awaiting: ["Security team"],
      due_at: "2026-12-10",
      paused: false,
    });
    expect(
      screen.getByText("Waiting for Security team to decide on Pilot check."),
    ).toBeVisible();
  });

  it("falls back to the decision-maker without review details", () => {
    card(base);
    expect(
      screen.getByText(
        "Waiting for the decision-maker to decide on Pilot check.",
      ),
    ).toBeVisible();
  });
});
