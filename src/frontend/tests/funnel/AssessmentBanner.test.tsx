import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reviewAttempt } from "./AssessmentFixtures";
import { authority, baseDecision, openCheckpoint } from "./DecisionFixtures";
import { makeDetail } from "./ProjectFixtures";

const decisions = vi.hoisted(() => ({
  withdrawSubmission: vi.fn(),
  getAttemptEmail: vi.fn(),
}));
const api = vi.hoisted(() => ({
  replyToMoreInfo: vi.fn(),
  continueAtRisk: vi.fn(),
}));
vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/assessments", () => api);

import {
  CheckpointStateBanner,
  ProjectStateBanners,
  decisionBannerText,
} from "../../src/funnel/CheckpointStateBanner";
import type { CheckpointAttempt } from "../../src/funnel/projectTypes";

const apply = vi.fn((p: Promise<unknown>) => p) as never;

const security = authority({
  key: "security",
  label: "Security",
  team: { id: "t2", name: "Security team" },
});
const legal = authority({
  key: "legal",
  label: "Legal",
  team: { id: "t3", name: "Legal team" },
});

function checkpointWith(attemptOverrides = {}, overrides = {}) {
  const attempt = reviewAttempt(attemptOverrides);
  return openCheckpoint({
    key: "pilot-check",
    label: "Pilot check",
    open_attempt: { ...attempt, project: null },
    deciders: attempt.authorities,
    ...overrides,
  });
}

function renderBanner(
  checkpoint: ReturnType<typeof openCheckpoint>,
  compact = false,
) {
  return render(
    <MemoryRouter>
      <CheckpointStateBanner
        detail={makeDetail()}
        apply={apply}
        checkpoint={checkpoint}
        compact={compact}
      />
    </MemoryRouter>,
  );
}

describe("CheckpointStateBanner for self-assessments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("says which teams it was sent to and when it passes, with the clock", () => {
    renderBanner(
      checkpointWith({
        review_mode: "window",
        due_at: "2099-12-07",
        authorities: [security, legal],
      }),
    );
    expect(
      screen.getByText(
        "Sent to Security team, Legal team; passes on 7 Dec 2099 unless they object",
      ),
    ).toBeVisible();
    expect(screen.getByRole("timer")).toBeVisible();
    expect(screen.getByText("Security team: Waiting")).toBeVisible();
  });

  it("names the team that has the review, with chips and the deciders", () => {
    renderBanner(
      checkpointWith({
        review_mode: "decide",
        authorities: [
          { ...security, status: "passed", outcome_label: "Go" },
          legal,
        ],
        awaiting: ["Legal team"],
      }),
    );
    expect(screen.getByText("Awaiting review by Legal team")).toBeVisible();
    expect(screen.getByText("Security team: Approved")).toBeVisible();
    expect(screen.getByText("Legal team: Waiting")).toBeVisible();
    expect(screen.getByLabelText("Deciders")).toBeVisible();
  });

  it("shows a paused clock and lets the team reply to more information", async () => {
    api.replyToMoreInfo.mockResolvedValue(makeDetail());
    renderBanner(
      checkpointWith(
        {
          review_mode: "window",
          due_at: "2099-12-07",
          paused: true,
          remaining_days: 3,
          authorities: [
            {
              ...security,
              status: "more_info",
              rationale: "Where is the data stored?",
            },
          ],
        },
        { can_reply: true, paused: true },
      ),
    );
    expect(
      screen.getByText("More information asked by Security team"),
    ).toBeVisible();
    expect(
      screen.getByText("Security team asks: Where is the data stored?"),
    ).toBeVisible();
    expect(screen.getByText(/Paused: waiting for your answer/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Revise your answers" }),
    ).toHaveAttribute("href", "/projects/INN-0042/assess/pilot-check");
    const send = screen.getByRole("button", { name: "Send reply" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your reply"), {
      target: { value: "In the EU region" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.replyToMoreInfo).toHaveBeenCalledWith(
        "INN-0042",
        "pilot-check",
        {
          text: "In the EU region",
        },
      ),
    );
  });

  it("offers continuing at own risk with a recorded reason", async () => {
    api.continueAtRisk.mockResolvedValue(makeDetail());
    renderBanner(
      checkpointWith(
        {
          review_mode: "window",
          due_at: "2099-12-07",
          authorities: [security],
        },
        { can_continue_at_risk: true },
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Continue at own risk" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/recorded and the reviewers can see/),
    ).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Deadline" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Continue at own risk" }),
    );
    await waitFor(() =>
      expect(api.continueAtRisk).toHaveBeenCalledWith(
        "INN-0042",
        "pilot-check",
        "Deadline",
      ),
    );
  });

  it("shows the flag once continuing at own risk is recorded", () => {
    renderBanner(
      checkpointWith(
        {
          review_mode: "window",
          due_at: "2099-12-07",
          authorities: [security],
        },
        {
          can_continue_at_risk: false,
          continuing_at_risk: {
            reason: "Deadline",
            by_name: "Sam",
            at: "2026-12-02T10:00:00Z",
          },
        },
      ),
    );
    expect(
      screen.getByText(
        /Continuing at own risk since 2 Dec 2026 \(Sam\): Deadline/,
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Continue at own risk" }),
    ).toBeNull();
  });
});

function decision(overrides: Partial<CheckpointAttempt>): CheckpointAttempt {
  return {
    ...baseDecision,
    kind: "checkpoint",
    checkpoint_key: "pilot-check",
    checkpoint_label: "Pilot check",
    outcome_label: "Go",
    effect: "advance",
    decision_date: "2026-12-04",
    submitted_at: "2026-12-01T09:00:00Z",
    superseded_by_id: null,
    ...overrides,
  };
}

describe("results of self-assessments", () => {
  it("words an automatic pass", () => {
    const banner = decisionBannerText(
      decision({ decided_by_name: "Automatic: all answers safe" }),
    );
    expect(banner?.variant).toBe("success");
    expect(banner?.text).toContain(
      "Passed automatically: all answers were in the safe range",
    );
  });

  it("words a pass by silence", () => {
    const banner = decisionBannerText(
      decision({
        decided_by_name: "Passed: no objection within 5 working days",
      }),
    );
    expect(banner?.text).toContain("no objection within 5 working days");
  });

  it("shows not passed with the reasons and a way to revise", () => {
    const detail = makeDetail({
      decisions: [
        decision({
          effect: "stay",
          reviews: [
            { ...security, status: "not_passed", rationale: "Unsafe storage" },
          ],
        }),
      ],
      current_phase: {
        ...makeDetail().current_phase,
        checkpoints: [
          {
            ...openCheckpoint(),
            key: "pilot-check",
            open_attempt: null,
            form: { fields: [], deliverables: [], questionnaires: ["sec"] },
          },
        ],
      },
    });
    render(
      <MemoryRouter>
        <ProjectStateBanners detail={detail} apply={apply} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Pilot check: Not passed")).toBeVisible();
    expect(screen.getByText("Security team: Unsafe storage")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Revise and resubmit" }),
    ).toHaveAttribute("href", "/projects/INN-0042/assess/pilot-check");
  });
});
