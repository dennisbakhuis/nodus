import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { authority, openCheckpoint } from "./DecisionFixtures";
import { makeDetail } from "./ProjectFixtures";
import { ProjectHeaderSection } from "../../src/funnel/ProjectHeaderSection";
import { SubmitFirstNote } from "../../src/funnel/ProjectDecisionsSection";
import type { CheckpointView } from "../../src/funnel/projectTypes";

function renderHeader(decision: { has_account: boolean } | null | undefined) {
  render(
    <MemoryRouter>
      <ProjectHeaderSection
        detail={makeDetail({ business_owner_decision: decision })}
        apply={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe("business owner hint in the project header", () => {
  it("says the owner decides when they have an account", () => {
    renderHeader({ has_account: true });
    expect(
      screen.getByText("Decides checkpoints for this project"),
    ).toBeInTheDocument();
  });

  it("says a writer or admin records when there is no account", () => {
    renderHeader({ has_account: false });
    expect(
      screen.getByText(
        "Has no Nodus account: a writer or admin records their decision",
      ),
    ).toBeInTheDocument();
  });

  it("shows nothing when no checkpoint is decided by that role", () => {
    renderHeader(null);
    expect(screen.queryByText(/Decides checkpoints/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no Nodus account/)).not.toBeInTheDocument();
  });
});

function noAttempt(overrides: Partial<CheckpointView>): CheckpointView {
  return openCheckpoint({
    state: "not_started",
    open_attempt: null,
    can_submit: false,
    can_decide: false,
    decide_as: [],
    deciders: [
      authority({
        kind: "role",
        team: null,
        members: [],
        role_holders: [{ name: "Bea Owner", has_account: true }],
      }),
    ],
    ...overrides,
  });
}

describe("checkpoint line before submission", () => {
  it("tells a decider the checkpoint must be submitted first", () => {
    render(
      <SubmitFirstNote
        checkpoint={noAttempt({ decider_after_submit: true })}
      />,
    );
    expect(
      screen.getByText(/must first be submitted for decision by an editor/),
    ).toBeInTheDocument();
  });

  it("tells an editor who will decide after submitting", () => {
    render(<SubmitFirstNote checkpoint={noAttempt({ can_submit: true })} />);
    expect(
      screen.getByText("After you submit, Bea Owner will decide."),
    ).toBeInTheDocument();
  });

  it("stays quiet for everyone else", () => {
    const { container } = render(
      <SubmitFirstNote checkpoint={noAttempt({})} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
