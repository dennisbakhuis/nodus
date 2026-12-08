import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProposePage } from "../../src/funnel/ProposePage";
import { INTAKE_METHODS, proposal, triage } from "./ProposalFixtures";

const getIntake = vi.fn();
const triageProposal = vi.fn();
const getProposal = vi.fn();
const createProposal = vi.fn();
const patchProposal = vi.fn();
const submitProposal = vi.fn();
const withdrawProposal = vi.fn();
const resubmitProposal = vi.fn();
const searchPersonOptions = vi.fn();

vi.mock("../../src/api/proposals", () => ({
  getIntake: () => getIntake(),
  triageProposal: (b: unknown) => triageProposal(b),
  getProposal: (id: string) => getProposal(id),
  createProposal: (b: unknown) => createProposal(b),
  patchProposal: (id: string, b: unknown) => patchProposal(id, b),
  submitProposal: (id: string, j?: string) => submitProposal(id, j),
  withdrawProposal: (id: string) => withdrawProposal(id),
  resubmitProposal: (id: string, b: unknown) => resubmitProposal(id, b),
}));
const getPublishedVersion = vi.fn();
vi.mock("../../src/api/methods", () => ({
  getPublishedVersion: (k: string) => getPublishedVersion(k),
}));
vi.mock("../../src/api/funnel", () => ({
  searchPersonOptions: (q: string) => searchPersonOptions(q),
}));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/projects/propose" element={<ProposePage />} />
        <Route path="/projects/proposals/:id" element={<ProposePage />} />
      </Routes>
      <Where />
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
    expect(screen.getByText(/you become its owner/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My proposals" })).toHaveAttribute(
      "href",
      "/projects?view=proposals",
    );
    expect(createProposal).toHaveBeenCalledWith(
      expect.objectContaining({ division: "Ops", summary: "A twin" }),
    );
    expect(submitProposal).toHaveBeenCalledWith("new1", undefined);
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
    expect(await screen.findByText("Draft saved")).toBeInTheDocument();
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
