import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  boardCheckpoint,
  editorPermissions,
  makeDetail,
  methodVersion,
  readerPermissions,
} from "./ProjectFixtures";

const funnel = vi.hoisted(() => ({
  getProject: vi.fn(),
  patchProject: vi.fn(),
  updateProjectStep: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  stopProject: vi.fn(),
  holdProject: vi.fn(),
  listProjectEvents: vi.fn(),
  searchPersonOptions: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../src/api/funnel", () => funnel);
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

import { ApiError } from "../../src/api/client";
import ProjectPage, {
  ProjectPage as Named,
} from "../../src/funnel/ProjectPage";

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/projects/INN-0042"]}>
      <Routes>
        <Route path="/projects/:identifier" element={<ProjectPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProjectPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    funnel.searchPersonOptions.mockResolvedValue([]);
    funnel.getProject.mockResolvedValue(makeDetail());
    funnel.listProjectEvents.mockResolvedValue({ items: [], total: 0 });
  });

  it("exports the page as default and named export", () => {
    expect(Named).toBe(ProjectPage);
  });

  it("renders every section from the detail", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Grid digital twin" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Projects›INN-0042");
    expect(screen.getByText("Track: Technical Services")).toBeInTheDocument();
    expect(screen.getByText("Way forward: Buy")).toBeInTheDocument();
    expect(screen.getByText("Not checked recently")).toBeInTheDocument();
    expect(screen.getByText("Need a pilot site")).toBeInTheDocument();
    const phases = screen.getByRole("list", { name: "Phases" });
    expect(within(phases).getAllByRole("listitem")).toHaveLength(3);
    expect(within(phases).getByText("Done 10 Oct 2026")).toBeInTheDocument();
    expect(screen.queryByText(/0 of 1 step done/)).not.toBeInTheDocument();
    expect(screen.getByText("Build the demo")).toBeInTheDocument();
    expect(screen.getByText("Sign the data agreement")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("Closed actions (1)")).toBeInTheDocument();
    expect(screen.getByText(/Sam Sponsor/)).toBeInTheDocument();
    expect(screen.getByText("Eddie Editor")).toBeInTheDocument();
    expect(screen.getByText("Digital twin")).toBeInTheDocument();
    expect(screen.getByText("Core enabler")).toBeInTheDocument();
    expect(screen.getByText("Project wiki page")).toBeInTheDocument();
    expect(screen.getByText(/INN-0007 Sister project/)).toBeInTheDocument();
    expect(
      screen.getByText("Recorded by an administrator"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Supersedes an earlier record"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Condition: Sign the data agreement"),
    ).toBeInTheDocument();
    expect(screen.getByText("All activity")).toBeInTheDocument();
    expect(
      screen.getByText("Step 'Build the demo' is still open"),
    ).toBeInTheDocument();
  });

  it("shows not found and no access states", async () => {
    funnel.getProject.mockRejectedValueOnce(new ApiError(404, "nope"));
    const { unmount } = renderPage();
    expect(await screen.findByText(/was not found/)).toBeInTheDocument();
    unmount();
    funnel.getProject.mockRejectedValueOnce(new ApiError(403, "no"));
    renderPage();
    expect(await screen.findByText(/do not have access/)).toBeInTheDocument();
  });

  it("is read-only without edit permission", async () => {
    funnel.getProject.mockResolvedValue(
      makeDetail({ permissions: readerPermissions }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    expect(screen.queryByText("Edit title")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Confirm it is up to date"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Add details")).not.toBeInTheDocument();
    expect(
      screen.getByText("Nothing for you to do right now"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Record result")).not.toBeInTheDocument();
    expect(screen.queryByText("Add action")).not.toBeInTheDocument();
    expect(screen.queryByText("Unlink")).not.toBeInTheDocument();
    expect(screen.getByText("Build the demo")).toBeInTheDocument();
    expect(screen.queryByLabelText("Budget")).not.toBeInTheDocument();
    expect(screen.queryByText("Mark done anyway")).not.toBeInTheDocument();
  });

  it("ticks a step and uses the returned detail", async () => {
    funnel.updateProjectStep.mockResolvedValue(
      makeDetail({ title: "Updated after tick" }),
    );
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark done anyway" }),
    );
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "build-demo",
        { done: true },
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "Updated after tick" }),
    ).toBeInTheDocument();
  });

  it("saves a field through patchProject when it loses focus", async () => {
    funnel.patchProject.mockResolvedValue(makeDetail());
    renderPage();
    const input = await screen.findByLabelText("Budget");
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        field_values: { budget: 12 },
      }),
    );
  });

  it("saves a deliverable slot", async () => {
    funnel.updateProjectStep.mockResolvedValue(makeDetail());
    renderPage();
    const input = await screen.findByLabelText("Demo report");
    fireEvent.change(input, {
      target: { value: "https://example.org/report" },
    });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "build-demo",
        { deliverables: { report: "https://example.org/report" } },
      ),
    );
  });

  it("records a team checkpoint with rationale required and conditions sent", async () => {
    funnel.recordCheckpointDecision.mockResolvedValue(makeDetail());
    renderPage();
    fireEvent.click(await screen.findByText("Record result"));
    const submit = screen
      .getAllByRole("button", { name: "Record result" })
      .at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Go/));
    expect(
      screen.getByText("Moves to Scale and sets the route to Buy"),
    ).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rationale (required)"), {
      target: { value: "Looks good" },
    });
    expect(submit).toBeEnabled();
    fireEvent.click(screen.getByText("Add condition"));
    fireEvent.change(screen.getByLabelText("Condition 1"), {
      target: { value: "Sign the NDA" },
    });
    fireEvent.change(screen.getByLabelText("Decision date"), {
      target: { value: "2026-12-04" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0042",
        "pilot-review",
        expect.objectContaining({
          outcome_key: "go",
          decision_date: "2026-12-04",
          rationale: "Looks good",
          conditions: [
            { text: "Sign the NDA", owner_name: null, due_date: null },
          ],
        }),
      ),
    );
  });

  it("shows the authority for other rules and on-behalf only to admins", async () => {
    const base = makeDetail();
    funnel.getProject.mockResolvedValue({
      ...base,
      current_phase: { ...base.current_phase, checkpoints: [boardCheckpoint] },
    });
    const { unmount } = renderPage();
    expect(
      await screen.findByText("Decides: Decision board"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/its authority/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "More" }),
    ).not.toBeInTheDocument();
    unmount();

    funnel.getProject.mockResolvedValue({
      ...base,
      permissions: {
        ...editorPermissions,
        can_record_authority_checkpoints: true,
      },
      current_phase: { ...base.current_phase, checkpoints: [boardCheckpoint] },
    });
    funnel.recordCheckpointDecision.mockResolvedValue(base);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: "Record a decision taken elsewhere",
      }),
    );
    fireEvent.click(screen.getByLabelText(/Pause/));
    const submit = screen.getByRole("button", { name: "Record the decision" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Who took the decision/), {
      target: { value: "Decision board, 4 Dec" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(funnel.recordCheckpointDecision).toHaveBeenCalledWith(
        "INN-0042",
        "board",
        expect.objectContaining({
          on_behalf: "Decision board, 4 Dec",
          authority_key: "board",
        }),
      ),
    );
  });

  it("requires a reason and a lesson to stop", async () => {
    funnel.stopProject.mockResolvedValue(makeDetail({ status: "stopped" }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Stop project" }));
    const submit = screen.getByRole("button", { name: "Stop project" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason (required)"), {
      target: { value: "No budget" },
    });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Lesson learned (required)"), {
      target: { value: "Ask earlier" },
    });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() =>
      expect(funnel.stopProject).toHaveBeenCalledWith("INN-0042", {
        reason: "No budget",
        lesson_learned: "Ask earlier",
      }),
    );
  });

  it("loads the activity with the page and keeps other events under All activity", async () => {
    funnel.listProjectEvents.mockResolvedValue({
      items: [
        {
          id: "e1",
          at: "2026-11-02T10:00:00Z",
          actor_name: "Olga Owner",
          kind: "reviewed",
          summary: "Marked as reviewed",
          detail: {},
        },
        {
          id: "e2",
          at: "2026-11-03T10:00:00Z",
          actor_name: "Olga Owner",
          kind: "held",
          summary: "Put on hold: waiting for budget",
          detail: {},
        },
      ],
      total: 2,
    });
    renderPage();
    await screen.findByText("All activity");
    const activity = await screen.findByRole("list", {
      name: "Activity",
      hidden: true,
    });
    expect(
      within(activity).getByText("Marked as reviewed"),
    ).toBeInTheDocument();
    expect(within(activity).queryByText(/Put on hold/)).toBeNull();
    const decisions = screen.getByRole("list", { name: "Decision timeline" });
    expect(
      within(decisions).getByText("Put on hold: waiting for budget"),
    ).toBeInTheDocument();
  });

  it("puts the next step under the title and points to the steps", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderPage();
    const card = await screen.findByRole("region", { name: "Next step" });
    expect(card).toHaveTextContent(
      "Your team: finish 1 step, then record the result of Pilot review.",
    );
    const header = screen.getByRole("region", { name: "Project header" });
    expect(
      header.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(
      within(card).getByRole("button", { name: "Go to the steps" }),
    );
    expect(scroll).toHaveBeenCalled();
  });

  it("shows the header with phase position, people and check state", async () => {
    renderPage();
    const header = await screen.findByRole("region", {
      name: "Project header",
    });
    expect(within(header).getByText("Phase 2 of 3")).toBeInTheDocument();
    expect(within(header).getByText("Demonstration")).toBeInTheDocument();
    const people = within(header).getByRole("list", { name: "People" });
    expect(within(people).getByText("Olga Owner")).toBeInTheDocument();
    expect(within(people).getByText("Bo Owner")).toBeInTheDocument();
    expect(within(people).queryByText("BO")).toBeNull();
    expect(
      within(header).getByText("Last checked").parentElement,
    ).toHaveTextContent("Last checked1 Nov 2026");
    expect(within(header).getByText("Edit details")).toBeInTheDocument();
  });

  it("hides empty details behind Add details and saves them", async () => {
    funnel.getProject.mockResolvedValue(
      makeDetail({
        division: null,
        business_owner: null,
        last_reviewed_at: null,
      }),
    );
    funnel.patchProject.mockResolvedValue(makeDetail());
    renderPage();
    const header = await screen.findByRole("region", {
      name: "Project header",
    });
    expect(within(header).queryByText("Division")).not.toBeInTheDocument();
    expect(within(header).queryByText("Not set")).not.toBeInTheDocument();
    expect(
      within(header).getByText("Last checked").parentElement,
    ).toHaveTextContent("Last checkedNot yet");
    fireEvent.click(within(header).getByText("Add details"));
    fireEvent.change(within(header).getByLabelText("Division"), {
      target: { value: "Grid" },
    });
    fireEvent.change(within(header).getByLabelText("Business owner"), {
      target: { value: "Ada Owner" },
    });
    fireEvent.click(within(header).getByText("Save details"));
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        division: "Grid",
        business_owner_name: "Ada Owner",
        business_owner_person_id: null,
      }),
    );
  });

  it("names the request section in plain words and prints no empty request", async () => {
    funnel.getProject.mockResolvedValue(makeDetail({ ask: "" }));
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "What we need" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No open request.")).not.toBeInTheDocument();
  });

  it("opens the whole process with the project's phase", async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the whole process" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/Your project is in Demonstration/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("link", { name: "How the process works" }),
    ).toHaveAttribute("href", "/projects/method");
    expect(
      within(dialog).getByRole("button", { name: /^Phase 2: Demonstration/ }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("table", { name: "Who decides in each phase" }),
    ).toBeInTheDocument();
  });

  it("offers who decides behind a disclosure under the stepper", async () => {
    renderPage();
    const summary = await screen.findByText("Who decides");
    expect(summary.tagName).toBe("SUMMARY");
    expect(
      screen.getByRole("table", { name: "Who decides in each phase" }),
    ).toBeInTheDocument();
  });

  it("offers the explain switch near the top and keeps the scroll targets", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    expect(
      screen.getByRole("switch", { name: "Explain this page" }),
    ).not.toBeChecked();
    expect(document.getElementById("project-phase")).not.toBeNull();
    expect(document.getElementById("checkpoint-pilot-review")).not.toBeNull();
  });

  it("puts the state of an open submission on the card under the banner id", async () => {
    const base = makeDetail();
    const open = {
      ...boardCheckpoint,
      state: "open" as const,
      can_withdraw: true,
      open_attempt: {
        id: "att1",
        status: "open" as const,
        checkpoint_key: "board",
        checkpoint_label: "Board decision",
        attempt_no: 1,
        ask: "Decide",
        recommendation: null,
        evidence: [],
        target_date: null,
        submitted_at: "2026-12-01T09:00:00Z",
        submitted_by_name: "Sam Submitter",
        snapshot: null,
        authorities: [],
        outcomes: [],
        session_id: null,
        paired_with: [],
        withdrawal: null,
        decision: null,
        can_decide: false,
        decide_as: [],
        excluded_reason: null,
        can_withdraw: true,
        project: null,
      },
    };
    funnel.getProject.mockResolvedValue({
      ...base,
      current_phase: { ...base.current_phase, checkpoints: [open] },
      next_checkpoint: open,
    });
    renderPage();
    const card = await screen.findByRole("region", { name: "Next step" });
    expect(card).toHaveAttribute("id", "checkpoint-state-board");
    expect(
      within(card).getByRole("button", { name: "Withdraw" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("status", { name: "Board decision state" }),
    ).toBeNull();
  });

  it("shows the record of a completed project in place of the next step", async () => {
    funnel.getProject.mockResolvedValue(
      makeDetail({
        status: "completed",
        end_state_label: "In service",
        record: {
          status: "completed",
          end_state_key: "service",
          end_state_label: "In service",
          decisions: [],
          deliverables: [],
        },
      }),
    );
    renderPage();
    expect(
      await screen.findByText("This project is completed: In service."),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "What we need" })).toBeNull();
    expect(screen.queryByText("Confirm it is up to date")).toBeNull();
  });

  it("names the access right Project lead in the header", async () => {
    renderPage();
    const header = await screen.findByRole("region", {
      name: "Project header",
    });
    expect(within(header).getByText("Project lead")).toBeInTheDocument();
    expect(within(header).queryByText("Owner")).toBeNull();
    expect(within(header).getByText("Business owner")).toBeInTheDocument();
  });

  it("hides empty sections and add actions from a reader", async () => {
    funnel.getProject.mockResolvedValue(
      makeDetail({
        permissions: readerPermissions,
        summary: "",
        ask: "",
        decisions: [],
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Grid digital twin" });
    expect(screen.queryByRole("heading", { name: "What we need" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Decisions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByText("Add details")).toBeNull();
  });
});
