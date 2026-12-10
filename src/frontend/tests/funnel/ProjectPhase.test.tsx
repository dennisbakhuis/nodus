import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  boardCheckpoint,
  editorPermissions,
  makeDetail,
  teamCheckpoint,
} from "./ProjectFixtures";
import { checkpointAttempt, openCheckpoint } from "./DecisionFixtures";
import { ProjectPhaseSection } from "../../src/funnel/ProjectPhaseSection";
import type { CheckpointView } from "../../src/funnel/projectTypes";

vi.mock("../../src/api/funnel", () => ({
  advanceProject: vi.fn(),
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  updateProjectStep: vi.fn(),
}));
vi.mock("../../src/api/decisions", () => ({ submitCheckpoint: vi.fn() }));

function renderSection(
  checkpoints: CheckpointView[],
  overrides: Parameters<typeof makeDetail>[0] = {},
) {
  const base = makeDetail(overrides);
  const detail = {
    ...base,
    current_phase: { ...base.current_phase, checkpoints },
  };
  return render(
    <MemoryRouter>
      <ProjectPhaseSection detail={detail} apply={vi.fn()} />
    </MemoryRouter>,
  );
}

describe("ProjectPhaseSection blocks", () => {
  it("labels the three blocks with counts and a progress line", () => {
    renderSection([teamCheckpoint, boardCheckpoint]);
    expect(
      screen.getByRole("heading", { level: 3, name: /1\. Do the work/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: /Get the decision \(0 of 2 checkpoints\)/,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("progressbar", { name: "Steps done" }),
    ).toBeVisible();
    expect(screen.getByText(/still to do/)).toBeVisible();
    expect(screen.queryByText(/step\(s\)/)).toBeNull();
  });

  it("marks only the next checkpoint and leaves the filled button to the next step block", () => {
    const second: CheckpointView = {
      ...teamCheckpoint,
      key: "second",
      label: "Second check",
    };
    renderSection([teamCheckpoint, second]);
    const buttons = screen.getAllByRole("button", { name: "Record result" });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toHaveClass("nd-btn--secondary");
    }
    expect(buttons[0]!.closest("[data-next]")).not.toBeNull();
    expect(buttons[1]!.closest("[data-next]")).toBeNull();
  });

  it("collapses a passed checkpoint to one line and shows it on request", () => {
    renderSection([
      {
        ...teamCheckpoint,
        passed: true,
        state: "passed",
        latest_decision: {
          ...makeDetail().decisions[0]!,
          decision_date: "2026-12-03",
          outcome_label: "Go",
        },
      },
    ]);
    expect(screen.getByText(/Passed/)).toBeVisible();
    expect(screen.queryByText("How this checkpoint works")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show Pilot review/ }));
    expect(screen.getByText("How this checkpoint works")).toBeInTheDocument();
  });

  it("names the decider and never says its authority", () => {
    renderSection([boardCheckpoint]);
    expect(screen.getByText("Decides: Decision board")).toBeVisible();
    expect(screen.queryByText(/its authority/)).toBeNull();
  });

  it("shows the empty-team warning to administrators only", () => {
    const empty: CheckpointView = {
      ...boardCheckpoint,
      deciders: [
        {
          key: "board",
          label: "Decision board",
          kind: "team",
          team: { id: "t1", name: "Review team" },
          bound: true,
          members: [],
          role_key: null,
          role_holders: [],
          note: null,
          status: "pending",
        } as never,
      ],
    };
    const { unmount } = renderSection([empty]);
    expect(screen.queryByText(/has no members/)).toBeNull();
    unmount();
    renderSection([empty], {
      permissions: { ...editorPermissions, is_admin: true },
    });
    const warning = screen.getByText(/has no members/);
    expect(within(warning).getByRole("link")).toHaveAttribute(
      "href",
      "/manage/teams",
    );
  });

  it("explains a checkpoint in a closed disclosure with outcome chips", () => {
    renderSection([{ ...teamCheckpoint, help: "Extra **help** text" }]);
    const summary = screen.getByText("How this checkpoint works");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(
      screen.getByText("Your team checks this itself and records the result."),
    ).toBeInTheDocument();
    expect(screen.getByText("help")).toBeInTheDocument();
    expect(screen.getByText("Go")).toBeInTheDocument();
  });

  it("writes the number of working days for an objection window", () => {
    renderSection([
      {
        ...boardCheckpoint,
        rule: "objection_window",
        wait_days: 3,
      },
    ]);
    expect(
      screen.getByText(/objection window of 3 working days/),
    ).toBeInTheDocument();
  });

  it("offers Submit for review on a submittable objection window", () => {
    const bare: CheckpointView = {
      ...boardCheckpoint,
      rule: "objection_window",
      can_submit: true,
    };
    renderSection([bare]);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Submit for review: Board decision",
    );
    expect(screen.getByLabelText(/Message for the reviewers/)).toBeVisible();
  });

  it("labels the reviewer action for a window without questionnaire", () => {
    renderSection([
      openCheckpoint({
        rule: "objection_window",
        open_attempt: checkpointAttempt({
          review_mode: "window",
          can_review: true,
        }),
      }),
    ]);
    expect(
      screen.getByRole("link", { name: "Review this submission" }),
    ).toBeVisible();
  });

  it("shows About this step only for steps with help", () => {
    const base = makeDetail();
    const steps = base.current_phase.steps.map((s, i) =>
      i === 0 ? { ...s, help: "Step help" } : s,
    );
    renderSection([], {
      current_phase: { ...base.current_phase, steps },
    });
    expect(screen.getAllByText("About this step")).toHaveLength(1);
  });
});
