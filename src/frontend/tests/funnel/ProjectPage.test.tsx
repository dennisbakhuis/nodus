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
    expect(screen.getByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("Need a pilot site")).toBeInTheDocument();
    const phases = screen.getByRole("list", { name: "Phases" });
    expect(within(phases).getAllByRole("listitem")).toHaveLength(3);
    expect(within(phases).getByText(/Decided 10 Oct 2026/)).toBeInTheDocument();
    expect(
      screen.getByText("Next checkpoint: Pilot review"),
    ).toBeInTheDocument();
    expect(screen.getByText("Build the demo")).toBeInTheDocument();
    expect(screen.getByText("Sign the data agreement")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("Closed actions (1)")).toBeInTheDocument();
    expect(screen.getByText(/Sam Sponsor/)).toBeInTheDocument();
    expect(screen.getByText("Eddie Editor")).toBeInTheDocument();
    expect(screen.getByText("Digital twin")).toBeInTheDocument();
    expect(screen.getByText("Core enabler")).toBeInTheDocument();
    expect(screen.getByText("Confluence page")).toBeInTheDocument();
    expect(screen.getByText(/INN-0007 Sister project/)).toBeInTheDocument();
    expect(screen.getByText("Administrative record")).toBeInTheDocument();
    expect(
      screen.getByText("Supersedes an earlier record"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Condition: Sign the data agreement"),
    ).toBeInTheDocument();
    expect(screen.getByText("Show activity")).toBeInTheDocument();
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
    expect(screen.queryByText("Mark as reviewed")).not.toBeInTheDocument();
    expect(screen.queryByText("Actions ▾")).not.toBeInTheDocument();
    expect(screen.queryByText("Record result")).not.toBeInTheDocument();
    expect(screen.queryByText("Add action")).not.toBeInTheDocument();
    expect(screen.queryByText("Save fields")).not.toBeInTheDocument();
    expect(screen.queryByText("Unlink")).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: /Build the demo/ }),
    ).toBeDisabled();
  });

  it("ticks a step and uses the returned detail", async () => {
    funnel.updateProjectStep.mockResolvedValue(
      makeDetail({ title: "Updated after tick" }),
    );
    renderPage();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /Build the demo/ }),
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

  it("saves a field through patchProject", async () => {
    funnel.patchProject.mockResolvedValue(makeDetail());
    renderPage();
    const input = await screen.findByLabelText("Budget");
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.click(screen.getByText("Save fields"));
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        field_values: { budget: 12 },
      }),
    );
  });

  it("saves a deliverable slot", async () => {
    funnel.updateProjectStep.mockResolvedValue(makeDetail());
    renderPage();
    fireEvent.change(await screen.findByLabelText(/Demo report/), {
      target: { value: "https://example.org/report" },
    });
    fireEvent.click(screen.getByText("Save Demo report"));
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
      screen.getByText("Moves to Scale and sets the path to Buy"),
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
      await screen.findByText("Decided by Decision board"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The decision is recorded by that authority."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Record on behalf…")).not.toBeInTheDocument();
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
    fireEvent.click(await screen.findByText("Record on behalf…"));
    fireEvent.click(screen.getByLabelText(/Pause/));
    const submit = screen.getByRole("button", { name: "Record on behalf" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Recorded on behalf of/), {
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
    fireEvent.click(await screen.findByText("Actions ▾"));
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

  it("loads activity when the section is opened", async () => {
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
      ],
      total: 1,
    });
    renderPage();
    await screen.findByText("Show activity");
    expect(funnel.listProjectEvents).not.toHaveBeenCalled();
    const details = screen.getByText("Show activity").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(await screen.findByText("Marked as reviewed")).toBeInTheDocument();
  });
});
