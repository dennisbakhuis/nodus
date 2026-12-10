import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openCheckpoint } from "./DecisionFixtures";
import { makeDetail } from "./ProjectFixtures";

const decisions = vi.hoisted(() => ({
  withdrawSubmission: vi.fn(),
  getAttemptEmail: vi.fn(),
}));
vi.mock("../../src/api/decisions", () => decisions);

import {
  CheckpointStateBanner,
  ProjectStateBanners,
  decisionBannerText,
} from "../../src/funnel/CheckpointStateBanner";
import { DeciderList } from "../../src/funnel/DeciderList";
import type { CheckpointAttempt } from "../../src/funnel/projectTypes";
import { authority, baseDecision } from "./DecisionFixtures";

const apply = vi.fn((p: Promise<unknown>) => p) as never;

function decision(overrides: Partial<CheckpointAttempt>): CheckpointAttempt {
  return {
    ...baseDecision,
    kind: "checkpoint",
    checkpoint_label: "Board decision",
    outcome_label: "Go",
    effect: "advance",
    decision_date: "2026-12-04",
    authority_label: "Decision board",
    submitted_at: "2026-12-01T09:00:00Z",
    superseded_by_id: null,
    ...overrides,
  };
}

describe("CheckpointStateBanner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("says who it was submitted to, when and by whom", () => {
    const checkpoint = openCheckpoint();
    render(
      <MemoryRouter>
        <CheckpointStateBanner
          detail={makeDetail()}
          apply={apply}
          checkpoint={checkpoint}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(
        "Submitted for decision to Decision board on 1 Dec 2026 by Sam Submitter",
      ),
    ).toBeVisible();
    expect(screen.getByText("Target date 10 Dec 2026")).toBeVisible();
  });

  it("withdraws with a reason for editors", async () => {
    decisions.withdrawSubmission.mockResolvedValue(makeDetail());
    render(
      <MemoryRouter>
        <CheckpointStateBanner
          detail={makeDetail()}
          apply={apply}
          checkpoint={openCheckpoint({ can_withdraw: true })}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.change(screen.getByLabelText(/Reason/), {
      target: { value: "Needs more work" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Withdraw submission" }),
    );
    await waitFor(() =>
      expect(decisions.withdrawSubmission).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        "Needs more work",
      ),
    );
  });

  it("hides withdraw when the caller cannot withdraw", () => {
    render(
      <MemoryRouter>
        <CheckpointStateBanner
          detail={makeDetail({
            permissions: { ...makeDetail().permissions, can_edit: false },
          })}
          apply={apply}
          checkpoint={openCheckpoint()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("copies the e-mail text and shows Copied", async () => {
    decisions.getAttemptEmail.mockResolvedValue({
      subject: "INN-0042 Grid digital twin: Board decision for decision",
      body: "Please decide.",
      link_path: "/projects/INN-0042",
    });
    render(
      <MemoryRouter>
        <CheckpointStateBanner
          detail={makeDetail()}
          apply={apply}
          checkpoint={openCheckpoint()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy as e-mail" }));
    expect(
      await screen.findByRole("button", { name: "Copied" }),
    ).toBeInTheDocument();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "Subject: INN-0042 Grid digital twin: Board decision for decision\n\nPlease decide.",
    );
  });
});

describe("ProjectStateBanners", () => {
  it("shows the open submission at the top of the page", () => {
    const base = makeDetail();
    render(
      <MemoryRouter>
        <ProjectStateBanners
          detail={{
            ...base,
            current_phase: {
              ...base.current_phase,
              checkpoints: [openCheckpoint()],
            },
          }}
          apply={apply}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Submitted for decision to/)).toBeVisible();
  });

  it("shows the way forward after a return", () => {
    render(
      <MemoryRouter>
        <ProjectStateBanners
          detail={makeDetail({
            decisions: [
              decision({
                effect: "return",
                outcome_label: "Revise",
                phase_after_label: "Idea",
              }),
            ],
          })}
          apply={apply}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(/Back in Idea; revise and submit again/),
    ).toBeVisible();
  });

  it("lets the reader dismiss a past result and remembers it", () => {
    const store: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
    const detail = makeDetail({ decisions: [decision({})] });
    const { unmount } = render(
      <MemoryRouter>
        <ProjectStateBanners detail={detail} apply={apply} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Board decision passed/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(screen.queryByText(/Board decision passed/)).toBeNull();
    unmount();
    render(
      <MemoryRouter>
        <ProjectStateBanners detail={detail} apply={apply} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Board decision passed/)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("gives an open submission an anchor for the next step card", () => {
    const base = makeDetail();
    render(
      <MemoryRouter>
        <ProjectStateBanners
          detail={{
            ...base,
            current_phase: {
              ...base.current_phase,
              checkpoints: [openCheckpoint()],
            },
          }}
          apply={apply}
        />
      </MemoryRouter>,
    );
    expect(document.getElementById("checkpoint-state-board")).not.toBeNull();
  });

  it("shows nothing for a direct record without a submission", () => {
    const { container } = render(
      <MemoryRouter>
        <ProjectStateBanners
          detail={makeDetail({ decisions: [decision({ submitted_at: null })] })}
          apply={apply}
        />
      </MemoryRouter>,
    );
    expect(container.textContent).toBe("");
  });
});

describe("decisionBannerText", () => {
  it.each([
    ["advance", "success", /passed/],
    ["hold", "warning", /on hold/],
    ["return", "warning", /revise and submit again/],
    ["stop", "error", /stopped/],
  ] as const)("describes %s", (effect, variant, text) => {
    const banner = decisionBannerText(
      decision({ effect, phase_after_label: "Idea" }),
    );
    expect(banner?.variant).toBe(variant);
    expect(banner?.text).toMatch(text);
  });
});

describe("DeciderList", () => {
  it("lists team members in an expandable list", () => {
    render(<DeciderList authorities={[authority()]} />);
    expect(screen.getByText("Decided by Decision board")).toBeVisible();
    expect(screen.getByText(/Team Board team \(2 members\)/)).toBeVisible();
    expect(screen.getByText("Mira Member, Strategy")).toBeInTheDocument();
  });

  it("names role holders and flags missing accounts", () => {
    render(
      <DeciderList
        authorities={[
          authority({
            kind: "role",
            team: null,
            members: [],
            role_holders: [
              { name: "Bo Owner", has_account: true },
              { name: "Cy Sponsor", has_account: false },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("Bo Owner, Cy Sponsor (no account)")).toBeVisible();
  });

  it("says when no team is bound, to administrators only", () => {
    const unbound = [authority({ bound: false, team: null, members: [] })];
    const { unmount } = render(<DeciderList authorities={unbound} />);
    expect(screen.queryByText(/No team is linked yet/)).toBeNull();
    unmount();
    render(
      <MemoryRouter>
        <DeciderList authorities={unbound} isAdmin />
      </MemoryRouter>,
    );
    expect(screen.getByText(/No team is linked yet/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Link a team in Manage, Teams" }),
    ).toHaveAttribute("href", "/manage/teams");
  });
});
