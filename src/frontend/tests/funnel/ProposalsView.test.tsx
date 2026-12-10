import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProposalsView } from "../../src/funnel/ProposalsView";
import { INTAKE_METHODS, proposal, triage } from "./ProposalFixtures";

const listProposals = vi.fn();
const getIntake = vi.fn();
const acceptProposal = vi.fn();
const declineProposal = vi.fn();
let isWriter = true;

vi.mock("../../src/api/proposals", () => ({
  listProposals: (q: unknown) => listProposals(q),
  getIntake: () => getIntake(),
  acceptProposal: (id: string, b: unknown) => acceptProposal(id, b),
  declineProposal: (id: string, r: string) => declineProposal(id, r),
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isWriter, isAdmin: false }),
}));

const validatable = {
  can_edit: false,
  can_submit: false,
  can_delete: false,
  can_withdraw: false,
  can_resubmit: false,
  can_accept: true,
  can_decline: true,
};

const others = proposal({
  id: "o1",
  title: "Other idea",
  submitted_at: "2026-11-12T09:00:00Z",
  permissions: validatable,
});
const older = proposal({
  id: "o0",
  title: "Older idea",
  submitted_at: "2026-11-01T09:00:00Z",
  permissions: validatable,
});
const mine = proposal({
  id: "m1",
  title: "My idea",
  proposer: { user_id: "me", name: "Me Myself" },
});

function renderView(state?: unknown) {
  render(
    <MemoryRouter initialEntries={[{ pathname: "/projects", state }]}>
      <ProposalsView />
    </MemoryRouter>,
  );
}

function onlyMine(items: ReturnType<typeof proposal>[]) {
  listProposals.mockImplementation((q: { mine?: boolean }) =>
    Promise.resolve({
      items: q.mine ? items : [],
      total: q.mine ? items.length : 0,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  isWriter = true;
  getIntake.mockResolvedValue({ methods: INTAKE_METHODS });
  listProposals.mockImplementation((q: { mine?: boolean }) =>
    Promise.resolve(
      q.mine
        ? { items: [mine], total: 1 }
        : { items: [others, older, mine], total: 3 },
    ),
  );
});

describe("ProposalsView", () => {
  it("lists my proposals and the ones to validate, oldest first", async () => {
    renderView();
    const toValidate = await screen.findByRole("region", {
      name: "To validate",
    });
    const names = within(toValidate)
      .getAllByRole("article")
      .map((a) => a.getAttribute("aria-label"));
    expect(names).toEqual([
      "Proposal Older idea",
      "Proposal My idea",
      "Proposal Other idea",
    ]);
    expect(within(toValidate).getByText("3")).toBeInTheDocument();
    const own = screen.getByRole("region", { name: "My proposals" });
    expect(within(own).getByText("My idea")).toBeInTheDocument();
  });

  it("hides To validate from readers", async () => {
    isWriter = false;
    renderView();
    await screen.findByRole("region", { name: "My proposals" });
    expect(screen.queryByRole("region", { name: "To validate" })).toBeNull();
    expect(listProposals).toHaveBeenCalledTimes(1);
  });

  it("shows no validate buttons on a proposal the caller may not validate", async () => {
    renderView();
    const toValidate = await screen.findByRole("region", {
      name: "To validate",
    });
    const card = within(toValidate).getByRole("article", {
      name: "Proposal My idea",
    });
    expect(within(card).queryByRole("button", { name: "Accept" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Decline" })).toBeNull();
    const other = within(toValidate).getByRole("article", {
      name: "Proposal Other idea",
    });
    expect(within(other).getByRole("button", { name: "Accept" })).toBeEnabled();
  });

  it("shows the answers with the question text and the result", async () => {
    renderView();
    const toValidate = await screen.findByRole("region", {
      name: "To validate",
    });
    const card = within(toValidate).getByRole("article", {
      name: "Proposal Other idea",
    });
    expect(within(card).getByText("This fits the process")).toBeInTheDocument();
    expect(within(card).queryByRole("list")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Show answers" }));
    expect(
      within(card).getByText(/Is the approach new to the organisation\?/),
    ).toBeInTheDocument();
  });

  it("declines only with a reason", async () => {
    declineProposal.mockResolvedValue(
      proposal({ ...others, status: "declined" }),
    );
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Other idea",
    });
    fireEvent.click(within(card).getByRole("button", { name: "Decline" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Decline proposal" }),
    );
    expect(await screen.findByText("A reason is required")).toBeInTheDocument();
    expect(declineProposal).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason/), {
      target: { value: "Duplicate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Decline proposal" }));
    await waitFor(() =>
      expect(declineProposal).toHaveBeenCalledWith("o1", "Duplicate"),
    );
    expect(
      await screen.findByText(/Declined "Other idea"/),
    ).toBeInTheDocument();
  });

  it("accepts the default result without an override reason and names the project lead", async () => {
    acceptProposal.mockResolvedValue(
      proposal({ ...others, status: "accepted" }),
    );
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Other idea",
    });
    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    expect(
      await screen.findByText(/Pat Proposer becomes its project lead/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Override reason/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Accept proposal" }));
    await waitFor(() =>
      expect(acceptProposal).toHaveBeenCalledWith(
        "o1",
        expect.objectContaining({ kind: "proceed", method_key: "five-phase" }),
      ),
    );
  });

  it("requires an override reason when the result is changed", async () => {
    acceptProposal.mockResolvedValue(
      proposal({ ...others, status: "accepted" }),
    );
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Other idea",
    });
    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    fireEvent.change(await screen.findByLabelText("Track"), {
      target: { value: "biz" },
    });
    expect(screen.getByLabelText(/Override reason/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept proposal" }));
    expect(
      await screen.findByText("Give a reason for changing the result"),
    ).toBeInTheDocument();
    expect(acceptProposal).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Override reason/), {
      target: { value: "Fits business better" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept proposal" }));
    await waitFor(() =>
      expect(acceptProposal).toHaveBeenCalledWith(
        "o1",
        expect.objectContaining({
          track_key: "biz",
          override_reason: "Fits business better",
        }),
      ),
    );
  });

  it("requires a result and a reason to accept a stop result", async () => {
    listProposals.mockImplementation((q: { mine?: boolean }) =>
      Promise.resolve({
        items: q.mine
          ? []
          : [
              proposal({
                id: "s1",
                title: "Stopped idea",
                computed_result: triage({ kind: "stop", advice: "Not novel" }),
                permissions: validatable,
              }),
            ],
        total: 1,
      }),
    );
    acceptProposal.mockResolvedValue(proposal({ status: "accepted" }));
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Stopped idea",
    });
    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    expect(await screen.findByLabelText(/Override reason/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept proposal" }));
    expect(
      await screen.findByText("Choose what the proposal becomes"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Result"), {
      target: { value: "proceed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Accept proposal" }));
    expect(
      await screen.findByText("Give a reason for changing the result"),
    ).toBeInTheDocument();
    expect(acceptProposal).not.toHaveBeenCalled();
  });

  it("puts the result first with a link to the project and a track label", async () => {
    listProposals.mockImplementation((q: { mine?: boolean }) =>
      Promise.resolve({
        items: q.mine
          ? [
              proposal({
                id: "a1",
                title: "Accepted idea",
                status: "accepted",
                project_identifier: "INN-0004",
                final_result: {
                  kind: "track",
                  method_key: "five-phase",
                  track_key: "biz",
                  tracks: [],
                  overridden: false,
                },
              }),
            ]
          : [],
        total: 1,
      }),
    );
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Accepted idea",
    });
    expect(
      within(card).getByRole("link", { name: "INN-0004" }),
    ).toHaveAttribute("href", "/projects/INN-0004");
    expect(within(card).getByText("Accepted, became")).toBeInTheDocument();
    expect(
      within(card).getByText("Project on track Business services"),
    ).toBeInTheDocument();
    expect(within(card).queryByText(/biz/)).toBeNull();
  });

  it("says a directly started proposal was started, not accepted", async () => {
    onlyMine([
      proposal({
        id: "d1",
        title: "Direct idea",
        status: "accepted",
        direct: true,
        project_identifier: "INN-0011",
        second_project_identifier: "INN-0012",
        final_result: {
          kind: "paired",
          method_key: "five-phase",
          track_key: null,
          tracks: ["tech", "biz"],
          overridden: false,
        },
      }),
    ]);
    renderView();
    const card = await screen.findByRole("article", {
      name: "Proposal Direct idea",
    });
    expect(within(card).getByText("Started directly as")).toBeInTheDocument();
    expect(within(card).queryByText(/Accepted/)).toBeNull();
    expect(within(card).getByText(/Started by/)).toBeInTheDocument();
    expect(
      within(card).getByRole("link", { name: "INN-0011" }),
    ).toHaveAttribute("href", "/projects/INN-0011");
    expect(
      within(card).getByRole("link", { name: "INN-0012" }),
    ).toHaveAttribute("href", "/projects/INN-0012");
  });

  it("shows validators that a proposal was edited after submission", async () => {
    listProposals.mockImplementation((q: { mine?: boolean }) =>
      Promise.resolve(
        q.mine
          ? { items: [], total: 0 }
          : {
              items: [
                proposal({
                  ...others,
                  edited_at: "2026-11-20T09:00:00Z",
                }),
              ],
              total: 1,
            },
      ),
    );
    renderView();
    const toValidate = await screen.findByRole("region", {
      name: "To validate",
    });
    expect(
      within(toValidate).getByText("Edited after submission 20 Nov 2026"),
    ).toBeInTheDocument();
  });

  it("shows the notice it was sent to, for instance after a delete", async () => {
    renderView({ notice: 'Deleted "Old idea".' });
    expect(await screen.findByText('Deleted "Old idea".')).toBeInTheDocument();
  });

  it("offers to start a project when every startable method is direct", async () => {
    onlyMine([]);
    getIntake.mockResolvedValue({
      methods: [{ ...INTAKE_METHODS[0]!, mode: "direct" }],
    });
    renderView();
    expect(
      await screen.findByRole("link", { name: "Start a project" }),
    ).toHaveAttribute("href", "/projects/propose");
  });
});
