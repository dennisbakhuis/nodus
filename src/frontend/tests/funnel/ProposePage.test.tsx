import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProposePage } from "../../src/funnel/ProposePage";
import { ApiError } from "../../src/api/client";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import { INTAKE_METHODS, proposal, triage } from "./ProposalFixtures";

const getIntake = vi.fn();
const triageProposal = vi.fn();
const getProposal = vi.fn();
const createProposal = vi.fn();
const patchProposal = vi.fn();
const submitProposal = vi.fn();
const withdrawProposal = vi.fn();
const resubmitProposal = vi.fn();
const deleteProposal = vi.fn();
const searchPersonOptions = vi.fn();
const getTechnologyEvidence = vi.fn();
const auth = vi.hoisted(() => ({ isAdmin: false }));

vi.mock("../../src/api/proposals", () => ({
  getIntake: () => getIntake(),
  triageProposal: (b: unknown) => triageProposal(b),
  getProposal: (id: string) => getProposal(id),
  createProposal: (b: unknown) => createProposal(b),
  patchProposal: (id: string, b: unknown) => patchProposal(id, b),
  submitProposal: (id: string, j?: string) => submitProposal(id, j),
  withdrawProposal: (id: string) => withdrawProposal(id),
  resubmitProposal: (id: string, b: unknown) => resubmitProposal(id, b),
  deleteProposal: (id: string) => deleteProposal(id),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter: false, isAdmin: auth.isAdmin }),
}));
const getPublishedVersion = vi.fn();
vi.mock("../../src/api/methods", () => ({
  getPublishedVersion: (k: string) => getPublishedVersion(k),
}));
vi.mock("../../src/api/funnel", () => ({
  searchPersonOptions: (q: string) => searchPersonOptions(q),
}));

vi.mock("../../src/api/funnelRadar", () => ({
  getTechnologyEvidence: (id: string) => getTechnologyEvidence(id),
}));

function Where() {
  const location = useLocation();
  return (
    <div data-testid="where">
      {location.pathname}
      {location.search}
    </div>
  );
}

function ProjectsNotice() {
  const state = useLocation().state as { notice?: string } | null;
  return <div data-testid="notice">{state?.notice ?? ""}</div>;
}

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/projects/propose" element={<ProposePage />} />
          <Route path="/projects/proposals/:id" element={<ProposePage />} />
          <Route path="/projects" element={<ProjectsNotice />} />
          <Route path="/projects/:identifier" element={<div>project</div>} />
        </Routes>
        <Where />
      </ConfirmProvider>
    </MemoryRouter>,
  );
}

const draft = (over = {}) =>
  proposal({
    status: "draft",
    submitted_at: null,
    permissions: {
      can_edit: true,
      can_submit: true,
      can_delete: true,
      can_withdraw: true,
      can_resubmit: false,
      can_accept: false,
      can_decline: false,
    },
    ...over,
  });

async function answerAndWait(result: ReturnType<typeof triage>) {
  triageProposal.mockResolvedValue(result);
  fireEvent.click(
    await screen.findByLabelText(
      "Is the approach new to the organisation? Yes",
    ),
  );
}

describe("ProposePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: INTAKE_METHODS });
    searchPersonOptions.mockResolvedValue([]);
    getPublishedVersion.mockRejectedValue(new Error("offline"));
    createProposal.mockResolvedValue(draft({ id: "new1" }));
    patchProposal.mockResolvedValue(draft());
    submitProposal.mockResolvedValue(proposal());
  });

  it("computes the triage result as answers change and prefills the track", async () => {
    renderAt("/projects/propose");
    await answerAndWait(
      triage({
        kind: "track",
        track_key: "biz",
        track_label: "Business services",
      }),
    );
    expect(
      await screen.findByText("Suggested track: Business services"),
    ).toBeInTheDocument();
    expect(triageProposal).toHaveBeenCalledWith({
      method_key: "five-phase",
      answers: { novel: true },
    });
    expect(screen.getByLabelText("Track")).toHaveValue("biz");
  });

  it("requires a justification after a stop result", async () => {
    renderAt("/projects/propose");
    await answerAndWait(
      triage({ kind: "stop", advice: "Use the normal route." }),
    );
    await screen.findByText("Use the normal route.");
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "T" },
    });
    fireEvent.change(screen.getByLabelText("One-line summary"), {
      target: { value: "S" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(
      await screen.findByText("A justification is required"),
    ).toBeInTheDocument();
    expect(submitProposal).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Why do you want/), {
      target: { value: "Much larger scale" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    await waitFor(() =>
      expect(submitProposal).toHaveBeenCalledWith("new1", "Much larger scale"),
    );
  });

  it("saves a draft and opens it", async () => {
    renderAt("/projects/propose");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Twin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects/proposals/new1",
      ),
    );
    expect(createProposal).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Twin", method_key: "five-phase" }),
    );
    expect(submitProposal).not.toHaveBeenCalled();
  });

  it("needs a title and a summary to submit", async () => {
    renderAt("/projects/propose");
    await screen.findByLabelText("Title");
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(await screen.findByText("Title is required")).toBeInTheDocument();
    expect(screen.getByText("Summary is required")).toBeInTheDocument();
    expect(createProposal).not.toHaveBeenCalled();
  });

  it("submits and explains what happens next", async () => {
    renderAt("/projects/propose");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Twin" },
    });
    fireEvent.change(screen.getByLabelText("One-line summary"), {
      target: { value: "A twin" },
    });
    fireEvent.change(screen.getByLabelText("Division"), {
      target: { value: "Ops" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(await screen.findByText("Proposal submitted")).toBeInTheDocument();
    expect(screen.getByText(/you become its project lead/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My proposals" })).toHaveAttribute(
      "href",
      "/projects?view=proposals",
    );
    expect(createProposal).toHaveBeenCalledWith(
      expect.objectContaining({ division: "Ops", summary: "A twin" }),
    );
    expect(submitProposal).toHaveBeenCalledWith("new1", undefined);
  });

  it("asks the method's division field in place of the free text", async () => {
    getIntake.mockResolvedValue({
      methods: [
        {
          ...INTAKE_METHODS[0]!,
          division_field: {
            label: "Division",
            help: "",
            options: [
              { key: "onshore", label: "Onshore" },
              { key: "offshore", label: "Offshore" },
            ],
          },
        },
      ],
    });
    renderAt("/projects/propose");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Twin" },
    });
    const select = screen.getByLabelText("Division");
    expect(select.tagName).toBe("SELECT");
    expect(
      within(select as HTMLElement)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not chosen yet", "Onshore", "Offshore"]);
    fireEvent.change(select, { target: { value: "Offshore" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(createProposal).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Twin", division: "Offshore" }),
      ),
    );
  });

  it("keeps the free-text division when the method has no such field", async () => {
    renderAt("/projects/propose");
    expect((await screen.findByLabelText("Division")).tagName).toBe("INPUT");
  });

  it("skips the questions for a method without intake", async () => {
    getIntake.mockResolvedValue({
      methods: [{ ...INTAKE_METHODS[0]!, intake: null }],
    });
    renderAt("/projects/propose");
    await screen.findByLabelText("Title");
    expect(screen.queryByText("Is this an innovation?")).toBeNull();
  });

  it("offers a method picker when several methods exist", async () => {
    getIntake.mockResolvedValue({
      methods: [
        INTAKE_METHODS[0]!,
        {
          ...INTAKE_METHODS[0]!,
          key: "quick",
          name: "Quick wins",
          intake: null,
        },
      ],
    });
    renderAt("/projects/propose");
    expect(
      await screen.findByRole("radio", { name: /Five-phase funnel/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Quick wins/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Is this an innovation?")).toBeNull();
  });

  it("requires a relevance line when proposing from a technology", async () => {
    getTechnologyEvidence.mockResolvedValue({
      technology_id: "tech-1",
      name: "Graph database",
    });
    renderAt("/projects/propose?technology=tech-1&name=Graph%20database");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Twin" },
    });
    fireEvent.change(screen.getByLabelText("One-line summary"), {
      target: { value: "A twin" },
    });
    expect(screen.getByText("Graph database")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(
      await screen.findByText("Say how the technology is relevant"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/How is this technology relevant/), {
      target: { value: "Core store" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    await waitFor(() =>
      expect(createProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          technology_id: "tech-1",
          relevance: "Core store",
        }),
      ),
    );
  });

  it("shows the technology name from the API, not from the URL", async () => {
    getTechnologyEvidence.mockResolvedValue({
      technology_id: "tech-1",
      name: "Graph database",
    });
    renderAt("/projects/propose?technology=tech-1&name=Something%20else");
    expect(await screen.findByText("Graph database")).toBeInTheDocument();
    expect(screen.queryByText("Something else")).toBeNull();
    expect(getTechnologyEvidence).toHaveBeenCalledWith("tech-1");
  });

  it("refuses a technology id that does not resolve", async () => {
    getTechnologyEvidence.mockRejectedValue(new ApiError(404, "not found"));
    renderAt("/projects/propose?technology=nope&name=Graph%20database");
    expect(
      await screen.findByText(
        "The technology in this link could not be found.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
  });

  it("edits an existing draft with a patch", async () => {
    getProposal.mockResolvedValue(draft());
    renderAt("/projects/proposals/pr1");
    const title = await screen.findByLabelText("Title");
    expect(title).toHaveValue("Digital twin of the grid");
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(patchProposal).toHaveBeenCalledWith(
        "pr1",
        expect.objectContaining({ title: "Renamed" }),
      ),
    );
    expect(patchProposal.mock.calls[0]![1]).not.toHaveProperty("method_key");
    expect(await screen.findByText("Draft saved")).toBeInTheDocument();
  });

  it("keeps a division saved earlier that is not one of the options", async () => {
    getIntake.mockResolvedValue({
      methods: [
        {
          ...INTAKE_METHODS[0]!,
          division_field: {
            label: "Division",
            help: "",
            options: [{ key: "onshore", label: "Onshore" }],
          },
        },
      ],
    });
    getProposal.mockResolvedValue(draft({ division: "Grid Ops" }));
    renderAt("/projects/proposals/pr1");
    const title = await screen.findByLabelText("Title");
    const select = screen.getByLabelText("Division");
    expect(select).toHaveValue("Grid Ops");
    expect(
      within(select as HTMLElement)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not chosen yet", "Onshore", "Grid Ops"]);
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(patchProposal).toHaveBeenCalledWith(
        "pr1",
        expect.objectContaining({ title: "Renamed", division: "Grid Ops" }),
      ),
    );
  });

  it("never moves a draft whose process is no longer published", async () => {
    getProposal.mockResolvedValue(
      draft({ method_key: "gone", method_name: "Old funnel" }),
    );
    renderAt("/projects/proposals/pr1");
    expect(
      await screen.findByText(
        "Old funnel is no longer published. Choose another process to continue.",
      ),
    ).toBeInTheDocument();
    const other = screen.getByRole("radio", { name: /Five-phase funnel/ });
    expect(other).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(
        "This process is no longer published; choose another",
      ),
    ).toBeInTheDocument();
    expect(patchProposal).not.toHaveBeenCalled();

    fireEvent.click(other);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(patchProposal).toHaveBeenCalledWith(
        "pr1",
        expect.objectContaining({ method_key: "five-phase" }),
      ),
    );
  });
});

async function findBanner(text: string) {
  return waitFor(() => {
    const match = screen
      .getAllByRole("status")
      .find((b) => b.textContent === text);
    if (!match) throw new Error(`No banner "${text}"`);
    return match;
  });
}

describe("ProposePage status banners", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: INTAKE_METHODS });
  });

  it("shows a submitted proposal read-only with Withdraw", async () => {
    getProposal.mockResolvedValue(
      proposal({
        permissions: { ...proposal().permissions, can_withdraw: true },
      }),
    );
    withdrawProposal.mockResolvedValue(proposal({ status: "withdrawn" }));
    renderAt("/projects/proposals/pr1");
    expect(await findBanner("Waiting for validation")).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(await findBanner("Withdrawn")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });

  it("shows the decline reason and lets the proposer revise", async () => {
    getProposal.mockResolvedValue(
      proposal({
        status: "declined",
        decline_reason: "Already covered",
        permissions: { ...proposal().permissions, can_resubmit: true },
      }),
    );
    resubmitProposal.mockResolvedValue(draft({ id: "pr2" }));
    renderAt("/projects/proposals/pr1");
    expect(
      (await screen.findAllByText(/Already covered/)).length,
    ).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Revise and resubmit" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects/proposals/pr2",
      ),
    );
    expect(resubmitProposal).toHaveBeenCalledWith("pr1", { draft: true });
  });

  it("links to the projects of an accepted proposal", async () => {
    getProposal.mockResolvedValue(
      proposal({
        status: "accepted",
        project_identifier: "INN-0007",
        second_project_identifier: "INN-0008",
      }),
    );
    renderAt("/projects/proposals/pr1");
    expect(
      await screen.findByRole("link", { name: "INN-0007" }),
    ).toHaveAttribute("href", "/projects/INN-0007");
    expect(screen.getByRole("link", { name: "INN-0008" })).toBeInTheDocument();
  });

  it("shows a withdrawn proposal", async () => {
    getProposal.mockResolvedValue(proposal({ status: "withdrawn" }));
    renderAt("/projects/proposals/pr1");
    expect(await findBanner("Withdrawn")).toBeInTheDocument();
  });

  it("says when the proposal is not visible", async () => {
    const { ApiError } = await import("../../src/api/client");
    getProposal.mockRejectedValue(new ApiError(404, "nope"));
    renderAt("/projects/proposals/pr1");
    expect(
      await screen.findByText(/does not exist or is not visible/),
    ).toBeInTheDocument();
  });

  it("shows processes as cards and what happens next once one is chosen", async () => {
    getIntake.mockResolvedValue({
      methods: [
        INTAKE_METHODS[0]!,
        {
          ...INTAKE_METHODS[0]!,
          key: "quick",
          name: "Quick wins",
          intake: null,
        },
      ],
    });
    getPublishedVersion.mockImplementation((key: string) =>
      Promise.resolve({
        definition: {
          meta: { key, name: key, description: `About ${key}` },
          phases: [
            { key: "a", label: "Explore" },
            { key: "b", label: "Pilot" },
          ],
        },
      }),
    );
    renderAt("/projects/propose");
    expect(await screen.findByText("About quick")).toBeInTheDocument();
    expect(screen.getAllByText("2 phases")).toHaveLength(2);
    expect(screen.queryByText("What happens next")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Quick wins/ }));
    expect(screen.getByText("What happens next")).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: "Phases of the process" }),
    ).toBeInTheDocument();
    expect(screen.getByText("You describe the idea.")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Projects›New proposal");
  });

  it("skips the process choice when only one is published", async () => {
    renderAt("/projects/propose");
    await screen.findByLabelText("Title");
    expect(screen.queryByText("Choose a process")).toBeNull();
    expect(screen.getByText("What happens next")).toBeInTheDocument();
  });
});

const DIRECT = { ...INTAKE_METHODS[0]!, mode: "direct" as const };

async function fillAbout() {
  fireEvent.change(await screen.findByLabelText("Title"), {
    target: { value: "Twin" },
  });
  fireEvent.change(screen.getByLabelText("One-line summary"), {
    target: { value: "A twin" },
  });
}

async function answerAll(result = triage({ kind: "proceed" })) {
  triageProposal.mockResolvedValue(result);
  fireEvent.click(
    await screen.findByLabelText(
      "Is the approach new to the organisation? Yes",
    ),
  );
  fireEvent.click(screen.getByLabelText("Is the outcome uncertain? No"));
}

describe("ProposePage with direct intake", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.isAdmin = false;
    getIntake.mockResolvedValue({ methods: [DIRECT] });
    searchPersonOptions.mockResolvedValue([]);
    getPublishedVersion.mockRejectedValue(new Error("offline"));
    createProposal.mockResolvedValue(draft({ id: "new1" }));
  });

  it("speaks of starting a project", async () => {
    renderAt("/projects/propose");
    expect(
      await screen.findByRole("heading", { name: "Start a project" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("New project");
    expect(
      screen.getByRole("button", { name: "Start project" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Submit proposal" }),
    ).toBeNull();
    expect(screen.queryByText(/A curator checks/)).toBeNull();
    expect(
      screen.getByText(/The result decides whether a project starts/),
    ).toBeInTheDocument();
  });

  it("starts the project and opens it", async () => {
    submitProposal.mockResolvedValue(
      proposal({
        status: "accepted",
        direct: true,
        project_identifier: "INN-0009",
      }),
    );
    renderAt("/projects/propose");
    await fillAbout();
    await answerAll();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects/INN-0009",
      ),
    );
    expect(submitProposal).toHaveBeenCalledWith("new1", undefined);
  });

  it("links both projects of a paired result", async () => {
    submitProposal.mockResolvedValue(
      proposal({
        status: "accepted",
        direct: true,
        project_identifier: "INN-0009",
        second_project_identifier: "INN-0010",
      }),
    );
    renderAt("/projects/propose");
    await fillAbout();
    await answerAll();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    expect(await screen.findByText("Projects started")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "INN-0009" })).toHaveAttribute(
      "href",
      "/projects/INN-0009",
    );
    expect(screen.getByRole("link", { name: "INN-0010" })).toHaveAttribute(
      "href",
      "/projects/INN-0010",
    );
  });

  it("shows the advice of a stop result and does not let it start", async () => {
    renderAt("/projects/propose");
    await answerAndWait(
      triage({ kind: "stop", advice: "Run it as a regular PMP project." }),
    );
    expect(
      await screen.findByText("Run it as a regular PMP project."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/With this result no project starts/),
    ).toBeVisible();
    expect(screen.queryByLabelText(/Why do you want/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Start project" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  });

  it("shows the server's refusal", async () => {
    const { ApiError } = await import("../../src/api/client");
    submitProposal.mockRejectedValue(
      new ApiError(422, "x", {
        detail:
          "The triage result 'Not new' does not start a project. Use PMP.",
      }),
    );
    renderAt("/projects/propose");
    await fillAbout();
    await answerAll();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    expect(
      await screen.findByText(/does not start a project. Use PMP./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    await waitFor(() => expect(submitProposal).toHaveBeenCalledTimes(2));
    expect(createProposal).toHaveBeenCalledTimes(1);
    expect(patchProposal).toHaveBeenCalledWith("new1", expect.anything());
  });

  it("keeps Start disabled until every intake question is answered", async () => {
    renderAt("/projects/propose");
    await fillAbout();
    const start = screen.getByRole("button", { name: "Start project" });
    expect(start).toBeDisabled();
    expect(
      screen.getByText(
        /Answer all intake questions to start the project \(2 still open\)/,
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    await answerAndWait(triage({ kind: "proceed" }));
    expect(
      await screen.findByText(/Answer the last intake question/),
    ).toBeVisible();
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Is the outcome uncertain? No"));
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.queryByText(/Answer the last intake question/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createProposal).toHaveBeenCalled());
  });

  it("shows the waiting status when the result hands over to a validated process", async () => {
    submitProposal.mockResolvedValue(
      proposal({
        status: "submitted",
        direct: false,
        computed_result: triage({
          kind: "method",
          method_key: "loop",
          method_name: "Loop process",
        }),
      }),
    );
    renderAt("/projects/propose");
    await fillAbout();
    await answerAll(
      triage({
        kind: "method",
        method_key: "loop",
        method_name: "Loop process",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start project" }));
    expect(await screen.findByText("Proposal submitted")).toBeInTheDocument();
    expect(
      screen.getByText(/Your answers point to Loop process/),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "My proposals" })).toBeVisible();
    expect(screen.getByTestId("where")).toHaveTextContent("/projects/propose");
  });

  it("does not offer methods the caller may not start in", async () => {
    getIntake.mockResolvedValue({
      methods: [
        DIRECT,
        {
          ...INTAKE_METHODS[0]!,
          key: "writers",
          name: "Writers only",
          who_may_start: "writer",
          can_start: false,
        },
      ],
    });
    renderAt("/projects/propose");
    await screen.findByLabelText("Title");
    expect(screen.queryByRole("radio", { name: /Writers only/ })).toBeNull();
    expect(screen.queryByText("Choose a process")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Start project" }),
    ).toBeInTheDocument();
  });

  it("explains when no method can be started by the caller", async () => {
    getIntake.mockResolvedValue({
      methods: [{ ...DIRECT, who_may_start: "writer", can_start: false }],
    });
    renderAt("/projects/propose");
    expect(
      await screen.findByText("You cannot start a project here"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
  });
});

describe("ProposePage without a published process", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: [] });
    getPublishedVersion.mockRejectedValue(new Error("offline"));
  });

  it("says so instead of showing the form", async () => {
    auth.isAdmin = false;
    renderAt("/projects/propose");
    expect(
      await screen.findByText("No process is published yet"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Open the Process page" }),
    ).toBeNull();
  });

  it("links admins to the Process page", async () => {
    auth.isAdmin = true;
    renderAt("/projects/propose");
    expect(
      await screen.findByRole("link", { name: "Open the Process page" }),
    ).toHaveAttribute("href", "/manage/process");
  });
});

describe("ProposePage validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchPersonOptions.mockResolvedValue([]);
    getPublishedVersion.mockRejectedValue(new Error("offline"));
  });

  it("shows an error for a field that is not on the form in the banner", async () => {
    getIntake.mockResolvedValue({
      methods: [{ ...INTAKE_METHODS[0]!, key: "" }],
    });
    renderAt("/projects/propose");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Twin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a process",
    );
    expect(createProposal).not.toHaveBeenCalled();
  });
});

const submittedOwn = (over = {}) =>
  proposal({
    permissions: {
      ...proposal().permissions,
      can_edit: true,
      can_withdraw: true,
      can_delete: true,
    },
    ...over,
  });

describe("ProposePage editing a submitted proposal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: INTAKE_METHODS });
    searchPersonOptions.mockResolvedValue([]);
    getPublishedVersion.mockRejectedValue(new Error("offline"));
    triageProposal.mockResolvedValue(triage());
  });

  it("offers Edit only with permission", async () => {
    getProposal.mockResolvedValue(proposal());
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("patches the proposal and returns to the status view", async () => {
    getProposal.mockResolvedValue(submittedOwn());
    patchProposal.mockResolvedValue(
      submittedOwn({ title: "Renamed", edited_at: "2026-12-01T09:00:00Z" }),
    );
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const title = await screen.findByLabelText("Title");
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Submit proposal" }),
    ).toBeNull();
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProposal).toHaveBeenCalledWith(
        "pr1",
        expect.objectContaining({ title: "Renamed" }),
      ),
    );
    expect(patchProposal.mock.calls[0]![1]).not.toHaveProperty("justification");
    expect(await findBanner("Changes saved")).toBeInTheDocument();
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(screen.getByText("Renamed")).toBeInTheDocument();
    expect(
      screen.getByText("Edited after submission 1 Dec 2026"),
    ).toBeInTheDocument();
  });

  it("asks for a justification when the edit turns the result into a stop", async () => {
    getProposal.mockResolvedValue(submittedOwn());
    patchProposal.mockResolvedValue(submittedOwn());
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    triageProposal.mockResolvedValue(
      triage({ kind: "stop", advice: "Use the normal route." }),
    );
    fireEvent.click(
      await screen.findByLabelText("Is the outcome uncertain? No"),
    );
    await screen.findByText("Use the normal route.");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("A justification is required"),
    ).toBeInTheDocument();
    expect(patchProposal).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Why do you want/), {
      target: { value: "Much larger scale" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(patchProposal).toHaveBeenCalledWith(
        "pr1",
        expect.objectContaining({ justification: "Much larger scale" }),
      ),
    );
  });

  it("cancels back to the status view", async () => {
    getProposal.mockResolvedValue(submittedOwn());
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await findBanner("Waiting for validation")).toBeInTheDocument();
    expect(patchProposal).not.toHaveBeenCalled();
  });
});

describe("ProposePage deleting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: INTAKE_METHODS });
    searchPersonOptions.mockResolvedValue([]);
    getPublishedVersion.mockRejectedValue(new Error("offline"));
    deleteProposal.mockResolvedValue(undefined);
  });

  it("deletes a submitted proposal after confirmation", async () => {
    getProposal.mockResolvedValue(submittedOwn());
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete proposal?");
    expect(deleteProposal).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects?view=proposals",
      ),
    );
    expect(deleteProposal).toHaveBeenCalledWith("pr1");
    expect(screen.getByTestId("notice")).toHaveTextContent(
      'Deleted "Digital twin of the grid".',
    );
  });

  it("deletes a draft and returns to My work", async () => {
    getProposal.mockResolvedValue(draft());
    renderAt("/projects/proposals/pr1");
    expect(
      await screen.findByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Projects›My work›Draft");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete draft?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(screen.getByTestId("where")).toHaveTextContent(
        "/projects?view=my-work",
      ),
    );
  });

  it("keeps the proposal when the confirmation is cancelled", async () => {
    getProposal.mockResolvedValue(submittedOwn());
    renderAt("/projects/proposals/pr1");
    await findBanner("Waiting for validation");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(deleteProposal).not.toHaveBeenCalled();
  });

  it("deletes a draft from the form", async () => {
    getProposal.mockResolvedValue(draft());
    renderAt("/projects/proposals/pr1");
    await screen.findByLabelText("Title");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteProposal).toHaveBeenCalledWith("pr1"));
  });

  it("offers no Delete for an accepted proposal", async () => {
    getProposal.mockResolvedValue(
      proposal({ status: "accepted", project_identifier: "INN-0007" }),
    );
    renderAt("/projects/proposals/pr1");
    await screen.findByRole("link", { name: "INN-0007" });
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

describe("ProposePage showing a directly started proposal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getIntake.mockResolvedValue({ methods: [DIRECT] });
    getPublishedVersion.mockRejectedValue(new Error("offline"));
  });

  it("says it was started directly, not accepted", async () => {
    getProposal.mockResolvedValue(
      proposal({
        status: "accepted",
        direct: true,
        project_identifier: "INN-0009",
      }),
    );
    renderAt("/projects/proposals/pr1");
    expect(
      await screen.findByRole("link", { name: "INN-0009" }),
    ).toHaveAttribute("href", "/projects/INN-0009");
    expect(screen.getByText("Started directly as")).toBeInTheDocument();
    expect(screen.queryByText(/Accepted/)).toBeNull();
    expect(screen.getByText(/Started by Pat Proposer/)).toBeInTheDocument();
  });
});
