import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  authority,
  checkpointAttempt,
  openCheckpoint,
} from "./DecisionFixtures";
import {
  editorPermissions,
  makeDetail,
  methodVersion,
} from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  getProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  listProjectEvents: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  searchPersonOptions: vi.fn().mockResolvedValue([]),
}));
const decisions = vi.hoisted(() => ({
  submitCheckpoint: vi.fn(),
  withdrawSubmission: vi.fn(),
  getAttemptEmail: vi.fn(),
}));

vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/decisions", () => decisions);
vi.mock("../../src/api/methods", () => ({
  getVersion: vi.fn().mockResolvedValue(methodVersion),
}));
vi.mock("../../src/api/teams", () => ({
  searchTeamMemberOptions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/api/topics", () => ({ listTopics: vi.fn() }));
vi.mock("../../src/api/radar-snapshot", () => ({
  fetchCurrentRadar: vi.fn(),
}));
vi.mock("../../src/radar/DetailPanel", () => ({ DetailPanel: () => null }));
vi.mock("../../src/topic-detail/TopicDetailModal", () => ({
  TopicDetailModal: () => null,
}));

import { ProjectCheckpointDialog } from "../../src/funnel/ProjectCheckpointDialog";
import { ProjectDecideDialog } from "../../src/funnel/ProjectDecideDialog";
import ProjectPage from "../../src/funnel/ProjectPage";
import type { CheckpointView } from "../../src/funnel/projectTypes";

function detailWith(checkpoint: CheckpointView) {
  const base = makeDetail();
  return {
    ...base,
    current_phase: { ...base.current_phase, checkpoints: [checkpoint] },
  };
}

function renderDialog(
  checkpoint: CheckpointView,
  onSubmit = vi.fn().mockResolvedValue(undefined),
) {
  render(
    <MemoryRouter>
      <ProjectDecideDialog
        open
        detail={detailWith(checkpoint)}
        checkpoint={checkpoint}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  return onSubmit;
}

describe("ProjectDecideDialog", () => {
  it("shows the frozen evidence read-only above the form", () => {
    renderDialog(openCheckpoint());
    expect(screen.getByText("Go ahead with the pilot")).toBeVisible();
    expect(screen.getByRole("link", { name: "Business case" })).toHaveAttribute(
      "href",
      "https://example.org/case",
    );
    expect(screen.getByText(/Build the demo/)).toBeVisible();
    expect(screen.getByText("Done:")).toBeInTheDocument();
  });

  it("explains each outcome in words", () => {
    renderDialog(openCheckpoint());
    expect(screen.getByText("Moves to Scale")).toBeVisible();
    expect(screen.getByText("Returns the project to Idea")).toBeVisible();
  });

  it("requires a rationale for a result that does not pass", () => {
    renderDialog(openCheckpoint());
    const submit = screen.getByRole("button", { name: "Record decision" });
    fireEvent.click(screen.getByLabelText(/Go/));
    expect(submit).toBeEnabled();
    fireEvent.click(screen.getByLabelText(/Revise/));
    expect(submit).toBeDisabled();
    expect(screen.getByText(/Still needed: a rationale/)).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Rationale/), {
      target: { value: "Not ready" },
    });
    expect(submit).toBeEnabled();
  });

  it("sends conditions and follow-ups with the attempt id", async () => {
    const onSubmit = renderDialog(openCheckpoint());
    fireEvent.click(screen.getByLabelText(/Go/));
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    fireEvent.change(screen.getByLabelText("Condition 1"), {
      target: { value: "Sign the agreement" },
    });
    fireEvent.change(screen.getByLabelText("Owner of condition 1"), {
      target: { value: "Olga" },
    });
    fireEvent.change(screen.getByLabelText("Due date of condition 1"), {
      target: { value: "2026-12-20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add follow-up" }));
    fireEvent.change(screen.getByLabelText("Follow-up 1"), {
      target: { value: "Report back" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      outcome_key: "go",
      attempt_id: "att1",
      authority_key: "board",
      conditions: [
        {
          text: "Sign the agreement",
          owner_name: "Olga",
          due_date: "2026-12-20",
        },
      ],
      follow_ups: [{ text: "Report back", owner_name: null, due_date: null }],
    });
  });

  it("offers votes and veto only for team authorities", async () => {
    const onSubmit = renderDialog(openCheckpoint());
    expect(screen.getByLabelText("Votes for")).toBeVisible();
    fireEvent.click(screen.getByLabelText(/Go/));
    fireEvent.change(screen.getByLabelText("Votes for"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Votes against"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByLabelText("Veto used"));
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      vote_for: 4,
      vote_against: 1,
      veto: true,
    });
  });

  it("hides votes for a role authority", () => {
    renderDialog(
      openCheckpoint({
        open_attempt: checkpointAttempt({
          authorities: [
            authority({ key: "owner", kind: "role", team: null, members: [] }),
          ],
        }),
        decide_as: [{ authority_key: "owner", mode: "role_holder" }],
      }),
    );
    expect(screen.queryByLabelText("Votes for")).toBeNull();
    expect(screen.queryByLabelText("Veto used")).toBeNull();
  });

  it("requires who it is recorded for on behalf and warns on an override", async () => {
    const onSubmit = renderDialog(
      openCheckpoint({
        decide_as: [{ authority_key: "board", mode: "admin_override" }],
      }),
    );
    expect(screen.getByText(/override by an administrator/)).toBeVisible();
    fireEvent.click(screen.getByLabelText(/Go/));
    const submit = screen.getByRole("button", { name: "Record decision" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Recorded on behalf of/), {
      target: { value: "Decision board, 4 Dec" },
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      on_behalf: "Decision board, 4 Dec",
    });
  });
});

describe("ProjectCheckpointDialog", () => {
  it("asks who took the decision on a checkpoint without authorities", async () => {
    const checkpoint = openCheckpoint({
      authorities: [],
      state: "not_started",
      open_attempt: null,
    });
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <ProjectCheckpointDialog
          open
          onBehalf
          detail={detailWith(checkpoint)}
          checkpoint={checkpoint}
          onSubmit={onSubmit}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByLabelText("Business case agreed"));
    fireEvent.click(screen.getByLabelText(/Go/));
    const submit = screen.getByRole("button", { name: "Record the decision" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Who took the decision/), {
      target: { value: "Steering group, 4 Dec" },
    });
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      on_behalf: "Steering group, 4 Dec",
    });
  });
});

describe("Project page decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function renderPage() {
    return render(
      <MemoryRouter initialEntries={["/projects/INN-0042"]}>
        <Routes>
          <Route path="/projects/:identifier" element={<ProjectPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("shows the reason instead of the button for an excluded member", async () => {
    funnel.getProject.mockResolvedValue(
      detailWith(
        openCheckpoint({
          can_decide: false,
          decide_as: [],
          excluded_reason: "You edit this project, so you cannot decide it.",
        }),
      ),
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

  it("offers Submit for decision to an editor", async () => {
    funnel.getProject.mockResolvedValue(
      detailWith(
        openCheckpoint({
          state: "not_started",
          open_attempt: null,
          can_submit: true,
          can_decide: false,
          decide_as: [],
        }),
      ),
    );
    decisions.submitCheckpoint.mockResolvedValue(makeDetail());
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Submit for decision" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Recommendation/), {
      target: { value: "Go" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Submit for decision" }),
    );
    await waitFor(() =>
      expect(decisions.submitCheckpoint).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        { recommendation: "Go" },
      ),
    );
  });

  it("links the decide action to the decision page", async () => {
    funnel.getProject.mockResolvedValue(
      detailWith(openCheckpoint({ can_submit: false })),
    );
    renderPage();
    expect(await screen.findByRole("link", { name: "Decide" })).toHaveAttribute(
      "href",
      "/projects/INN-0042/decide/board",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps admin override as a decision taken elsewhere without an open submission", async () => {
    funnel.getProject.mockResolvedValue({
      ...detailWith(
        openCheckpoint({
          state: "not_started",
          open_attempt: null,
          can_decide: false,
          decide_as: [],
        }),
      ),
      permissions: {
        ...editorPermissions,
        can_record_authority_checkpoints: true,
      },
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: "Record a decision taken elsewhere",
      }),
    );
    expect(
      await screen.findByText(/recorded by an administrator for a decision/),
    ).toBeVisible();
  });
});
