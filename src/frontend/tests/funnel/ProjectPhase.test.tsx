import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  boardCheckpoint,
  editorPermissions,
  makeDetail,
  readerPermissions,
  teamCheckpoint,
} from "./ProjectFixtures";
import {
  authority,
  checkpointAttempt,
  openCheckpoint,
} from "./DecisionFixtures";

const funnel = vi.hoisted(() => ({
  advanceProject: vi.fn(),
  getProject: vi.fn(),
  patchProject: vi.fn(),
  recordCheckpointDecision: vi.fn(),
  updateProjectStep: vi.fn(),
}));
vi.mock("../../src/api/funnel", () => funnel);
vi.mock("../../src/api/decisions", () => ({ submitCheckpoint: vi.fn() }));

import { ApiError } from "../../src/api/client";
import {
  ProjectPhaseSection,
  revealPathItem,
  type PhaseViewer,
} from "../../src/funnel/ProjectPhaseSection";
import type {
  CheckpointView,
  CurrentStepView,
  PathItem,
  ProjectDetail,
} from "../../src/funnel/projectTypes";

const selfCheck: CheckpointView = {
  ...teamCheckpoint,
  key: "poc-self-check",
  label: "PoC self-check",
  description: "The team checks the proposal against five criteria.",
  position: { after_step: "poc-proposal" },
};

const hubApproval: CheckpointView = {
  ...boardCheckpoint,
  key: "hub-approval",
  label: "Hub approval of the PoC proposal",
  position: { after_step: "poc-proposal" },
  required: false,
  can_submit: true,
};

const wayForward: CheckpointView = {
  ...boardCheckpoint,
  key: "way-forward",
  label: "Way forward decision",
  position: "phase_end",
  readiness: {
    ready: false,
    steps_open: 2,
    item_count: 3,
    missing_count: 2,
    items: [],
    missing: [
      {
        kind: "field",
        key: "trl",
        label: "Technology readiness level",
        present: false,
        reason: "form",
        phase_key: "demo",
        step_key: "assess",
        field_key: "trl",
      },
      {
        kind: "deliverable",
        key: "proposal",
        label: "PoC Proposal",
        present: false,
        reason: "form",
        phase_key: "demo",
        step_key: "poc-proposal",
        field_key: null,
      },
    ],
  },
};

function step(overrides: Partial<CurrentStepView>): CurrentStepView {
  return {
    key: "s",
    label: "Step",
    description: "",
    deliverables: [],
    fields: [],
    done: false,
    done_at: null,
    done_by_name: null,
    deliverable_values: {},
    ...overrides,
  };
}

const steps: CurrentStepView[] = [
  step({
    key: "kickoff",
    label: "Hold the kick-off",
    description: "Meet the team.",
    done: true,
    done_source: "manual",
    manual: "done",
    done_by_name: "Olga Owner",
    done_at: "2026-12-01T10:00:00Z",
    contents: { filled: 0, total: 0 },
  }),
  step({
    key: "explore",
    label: "Explore the landscape",
    description: "Look around.",
    deliverables: [
      {
        key: "assessment",
        label: "Exploration Assessment",
        kind: "link",
        filled: true,
      },
    ],
    deliverable_values: { assessment: "https://example.org/assessment" },
    done: true,
    done_source: "contents",
    contents: { filled: 1, total: 1 },
  }),
  step({
    key: "assess",
    label: "Assess solutions",
    fields: ["trl"],
    done: true,
    done_source: "manual",
    manual: "done",
    done_by_name: "Bugár, Patrik",
    done_at: "2026-12-03T10:00:00Z",
    manual_by_name: "Bugár, Patrik",
    manual_at: "2026-12-03T10:00:00Z",
    missing_fields: ["trl"],
    contents: { filled: 0, total: 1 },
  }),
  step({
    key: "poc-proposal",
    label: "Self-check the PoC proposal",
    description:
      "Write the PoC proposal on one page: what you test, how long it takes, what it costs and how you will know it worked.",
    help: "The **Hub** reads it before the PoC starts.",
    fields: ["budget", "division"],
    deliverables: [
      {
        key: "proposal",
        label: "PoC Proposal",
        kind: "link",
        description: "One page.",
        template_url: "https://example.org/template",
        filled: false,
      },
    ],
    missing_fields: ["budget", "division"],
    contents: { filled: 0, total: 3 },
  }),
  step({
    key: "run-poc",
    label: "Run the PoC",
    fields: ["budget"],
    deliverables: [
      { key: "results", label: "PoC Results", kind: "link", filled: false },
    ],
    contents: { filled: 0, total: 2 },
  }),
];

const gate = { key: "poc-self-check", label: "PoC self-check" };
const path: PathItem[] = [
  pathItem("step", "kickoff", "done"),
  pathItem("step", "explore", "done"),
  pathItem("step", "assess", "done"),
  pathItem("step", "poc-proposal", "current"),
  pathItem("checkpoint", "poc-self-check", "later"),
  { ...pathItem("checkpoint", "hub-approval", "later"), optional: true },
  { ...pathItem("step", "run-poc", "later"), after_checkpoint: gate },
  { ...pathItem("checkpoint", "way-forward", "later"), after_checkpoint: gate },
];

function pathItem(
  kind: PathItem["kind"],
  key: string,
  state: PathItem["state"],
): PathItem {
  return {
    kind,
    key,
    label: key,
    state,
    after_checkpoint: null,
    optional: false,
  };
}

function phaseDetail(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  const base = makeDetail();
  return makeDetail({
    current_phase: {
      ...base.current_phase,
      description: "Find out whether it works.",
      help: "Long **phase** help.",
      steps,
      checkpoints: [selfCheck, hubApproval, wayForward],
      path,
      field_keys: ["division", "budget", "trl", "notes"],
      other_fields: ["notes"],
    },
    fields: [
      {
        key: "division",
        label: "Division",
        type: "select",
        options: [
          { key: "grid", label: "Grid Operations" },
          { key: "ts", label: "Technical Service" },
        ],
        required_from_phase: null,
        help: "Where the work sits.",
        missing: false,
      },
      {
        key: "budget",
        label: "Budget",
        type: "number",
        options: [],
        required_from_phase: null,
        help: "",
        missing: true,
        example: "In thousands of euros",
      },
      {
        key: "trl",
        label: "Technology readiness level",
        type: "number",
        options: [],
        required_from_phase: null,
        help: "",
        missing: false,
      },
      {
        key: "notes",
        label: "Notes",
        type: "long_text",
        options: [],
        required_from_phase: null,
        help: "",
        missing: false,
      },
    ],
    field_values: {},
    warnings: [],
    ...overrides,
  });
}

const apply = vi.fn((m: Promise<ProjectDetail>) => m);

function renderPhase(
  detail: ProjectDetail = phaseDetail(),
  options: { viewer?: PhaseViewer; url?: string } = {},
) {
  return render(
    <MemoryRouter initialEntries={[options.url ?? "/projects/INN-0042"]}>
      <ProjectPhaseSection
        detail={detail}
        apply={apply}
        viewer={options.viewer}
      />
    </MemoryRouter>,
  );
}

function row(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function body(id: string): HTMLElement {
  return document.getElementById(`${id}-body`)!;
}

beforeEach(() => {
  vi.clearAllMocks();
  apply.mockImplementation((m) => m);
  funnel.patchProject.mockResolvedValue(phaseDetail());
  funnel.updateProjectStep.mockResolvedValue(phaseDetail());
});

describe("the phase path", () => {
  it("lists steps and checkpoints in path order, a checkpoint between steps", () => {
    renderPhase();
    const list = screen.getByRole("list", { name: "Path of Demonstration" });
    expect(Array.from(list.children).map((li) => li.id)).toEqual([
      "step-kickoff",
      "step-explore",
      "step-assess",
      "step-poc-proposal",
      "checkpoint-poc-self-check",
      "checkpoint-hub-approval",
      "step-run-poc",
      "checkpoint-way-forward",
    ]);
    expect(
      screen.getByRole("heading", { name: /Current phase: Demonstration/ }),
    ).toHaveTextContent("3 of 7 done");
    expect(screen.queryByText(/Do the work/)).toBeNull();
    expect(screen.queryByText("Save fields")).toBeNull();
  });

  it("opens exactly the current item", () => {
    renderPhase();
    const toggles = screen
      .getAllByRole("button", { expanded: true })
      .filter((b) => b.getAttribute("aria-controls")?.endsWith("-body"));
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveTextContent("Self-check the PoC proposal");
    expect(body("step-poc-proposal")).toBeVisible();
    for (const id of [
      "step-explore",
      "step-assess",
      "checkpoint-poc-self-check",
      "step-run-poc",
      "checkpoint-way-forward",
    ]) {
      expect(body(id)).not.toBeVisible();
    }
    expect(row("step-poc-proposal")).toHaveAttribute("data-current", "true");
  });

  it("shows a done step as one line with its document and no strike-through", () => {
    renderPhase();
    const explore = row("step-explore");
    expect(body("step-explore")).not.toBeVisible();
    expect(
      within(explore).getByRole("link", { name: "Exploration Assessment" }),
    ).toHaveAttribute("href", "https://example.org/assessment");
    expect(explore.querySelector("s, del")).toBeNull();
  });

  it("shows who marked a step done by hand, short, with the full name as title", () => {
    renderPhase();
    const mark = within(row("step-assess")).getByText("PB · 3 Dec 2026");
    expect(mark).toHaveAttribute(
      "title",
      "Marked done by Bugár, Patrik on 3 Dec 2026",
    );
    expect(within(row("step-explore")).queryByText(/·/)).toBeNull();
  });

  it("greys a later step with the checkpoint it comes after, and still opens it", () => {
    renderPhase();
    const later = row("step-run-poc");
    expect(later).toHaveAttribute("data-state", "later");
    expect(within(later).getByText("after PoC self-check")).toBeVisible();
    fireEvent.click(
      within(later).getByRole("button", {
        name: /^Run the PoC ?\(not done\)$/,
      }),
    );
    expect(body("step-run-poc")).toBeVisible();
    expect(within(later).getByLabelText("PoC Results")).toBeEnabled();
  });

  it("puts the phase description and help under About this phase", () => {
    renderPhase();
    const summary = screen.getByText("About this phase");
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(
      within(details).getByText("Find out whether it works."),
    ).toBeTruthy();
    expect(within(details).getByText("phase")).toBeTruthy();
  });

  it("clamps the step description and opens the rest and the help on request", () => {
    renderPhase();
    const proposal = row("step-poc-proposal");
    const info = within(proposal).getByRole("button", {
      name: "About Self-check the PoC proposal",
    });
    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(
      within(proposal).getByText("Hub").closest("[hidden]"),
    ).not.toBeNull();
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(within(proposal).getByText("Hub")).toBeVisible();
  });

  it("builds the path from the steps and checkpoints when the server sends none", () => {
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: { ...base.current_phase, path: undefined },
    });
    const list = screen.getByRole("list", { name: "Path of Demonstration" });
    expect(Array.from(list.children).map((li) => li.id)).toEqual([
      "step-kickoff",
      "step-explore",
      "step-assess",
      "step-poc-proposal",
      "checkpoint-poc-self-check",
      "checkpoint-hub-approval",
      "step-run-poc",
      "checkpoint-way-forward",
    ]);
    expect(within(row("step-run-poc")).getByText("after PoC self-check"));
  });
});

describe("steps complete themselves", () => {
  it("reopens a step done by its contents", async () => {
    renderPhase();
    fireEvent.click(
      within(row("step-explore")).getByRole("button", {
        name: /^Explore the landscape ?\(done\)$/,
      }),
    );
    const explore = body("step-explore");
    expect(
      within(explore).getByText("Done: everything is filled in"),
    ).toBeVisible();
    fireEvent.click(within(explore).getByRole("button", { name: "Reopen" }));
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "explore",
        { done: false },
      ),
    );
  });

  it("marks a step with open contents done anyway", async () => {
    renderPhase();
    const proposal = body("step-poc-proposal");
    expect(within(proposal).getByText("0 of 3 filled in")).toBeVisible();
    fireEvent.click(
      within(proposal).getByRole("button", { name: "Mark done anyway" }),
    );
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "poc-proposal",
        { done: true },
      ),
    );
  });

  it("tells a step marked done by hand from one done by contents", () => {
    renderPhase();
    fireEvent.click(
      within(row("step-assess")).getByRole("button", {
        name: /^Assess solutions ?\(done\)$/,
      }),
    );
    expect(
      within(body("step-assess")).getByText(
        "Marked done by Bugár, Patrik on 3 Dec 2026",
      ),
    ).toBeVisible();
    expect(
      within(body("step-assess")).getByRole("button", { name: "Reopen" }),
    ).toBeVisible();
  });

  it("keeps a plain check box for a step without fields or documents", async () => {
    renderPhase();
    const box = within(row("step-kickoff")).getByRole("checkbox", {
      name: "Hold the kick-off",
    });
    expect(box).toBeChecked();
    expect(
      within(row("step-kickoff")).queryByRole("button", {
        name: /Reopen|Mark done anyway/,
      }),
    ).toBeNull();
    fireEvent.click(box);
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "kickoff",
        { done: false },
      ),
    );
  });
});

describe("fields on the path", () => {
  it("saves a field when it loses focus and says so quietly", async () => {
    renderPhase();
    const input = screen.getByLabelText("Budget");
    expect(input).toHaveAttribute("placeholder", "In thousands of euros");
    fireEvent.change(input, { target: { value: "12" } });
    expect(funnel.patchProject).not.toHaveBeenCalled();
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        field_values: { budget: 12 },
      }),
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("keeps the typed value and shows the error when saving fails", async () => {
    funnel.patchProject.mockRejectedValue(
      new ApiError(422, "bad", { detail: "Budget must be a number" }),
    );
    renderPhase();
    const input = screen.getByLabelText("Budget");
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.blur(input);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Budget must be a number",
    );
    expect(input).toHaveValue(12);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("saves a choice on change", async () => {
    renderPhase();
    fireEvent.change(screen.getByLabelText("Division"), {
      target: { value: "grid" },
    });
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        field_values: { division: "grid" },
      }),
    );
  });

  it("saves a date when it loses focus, not while it is typed", async () => {
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        other_fields: ["notes", "start"],
      },
      fields: [
        ...base.fields,
        {
          key: "start",
          label: "Start date",
          type: "date",
          options: [],
          required_from_phase: null,
          help: "",
          missing: false,
        },
      ],
    });
    const input = screen.getByLabelText("Start date");
    fireEvent.change(input, { target: { value: "2026-12-20" } });
    expect(funnel.patchProject).not.toHaveBeenCalled();
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.patchProject).toHaveBeenCalledWith("INN-0042", {
        field_values: { start: "2026-12-20" },
      }),
    );
  });

  it("sends the field saves of a project one after another", async () => {
    let release: (detail: ProjectDetail) => void = () => {};
    funnel.patchProject.mockImplementationOnce(
      () => new Promise<ProjectDetail>((resolve) => (release = resolve)),
    );
    renderPhase();
    fireEvent.change(screen.getByLabelText("Budget"), {
      target: { value: "12" },
    });
    fireEvent.blur(screen.getByLabelText("Budget"));
    fireEvent.change(screen.getByLabelText("Notes"), {
      target: { value: "Call the vendor" },
    });
    fireEvent.blur(screen.getByLabelText("Notes"));
    await waitFor(() => expect(funnel.patchProject).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(funnel.patchProject).toHaveBeenCalledTimes(1);
    await act(async () => release(phaseDetail()));
    await waitFor(() => expect(funnel.patchProject).toHaveBeenCalledTimes(2));
    expect(funnel.patchProject).toHaveBeenLastCalledWith("INN-0042", {
      field_values: { notes: "Call the vendor" },
    });
  });

  it("puts field help behind the info button and links it to the input", () => {
    renderPhase();
    const input = screen.getByLabelText("Division");
    const button = screen.getByRole("button", { name: "About Division" });
    const panel = document.getElementById(
      input.getAttribute("aria-describedby")!,
    )!;
    expect(panel).toHaveTextContent("Where the work sits.");
    expect(panel).not.toBeVisible();
    fireEvent.click(button);
    expect(panel).toBeVisible();
  });

  it("marks a field needed for an upcoming decision", () => {
    renderPhase();
    const budget = row("field-budget");
    expect(within(budget).getByText("Needed")).toBeVisible();
    expect(within(row("field-division")).queryByText("Needed")).toBeNull();
    expect(
      within(row("deliverable-poc-proposal-proposal")).getByText("Needed"),
    ).toBeVisible();
  });

  it("renders a field once and refers to it from a later step", () => {
    renderPhase(phaseDetail({ field_values: { budget: 12 } }));
    expect(screen.getAllByLabelText("Budget")).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: /^Run the PoC ?\(not done\)$/ }),
    );
    const run = body("step-run-poc");
    expect(within(run).getByText("Budget:")).toBeInTheDocument();
    expect(
      within(run).getByRole("link", { name: "at Self-check the PoC proposal" }),
    ).toHaveAttribute("href", "#field-budget");
  });

  it("lists fields bound to no step under Other details", () => {
    renderPhase();
    const others = screen.getByRole("region", { name: "Other details" });
    expect(within(others).getByLabelText("Notes")).toBeVisible();
  });

  it("shows a document slot with its description and template", async () => {
    renderPhase();
    const slot = row("deliverable-poc-proposal-proposal");
    expect(
      within(slot).getByRole("link", { name: "Template" }),
    ).toHaveAttribute("href", "https://example.org/template");
    expect(
      within(slot).getByRole("button", { name: "About PoC Proposal" }),
    ).toBeVisible();
    const input = within(slot).getByLabelText("PoC Proposal");
    fireEvent.change(input, { target: { value: "https://example.org/p" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "poc-proposal",
        { deliverables: { proposal: "https://example.org/p" } },
      ),
    );
  });

  it("never unmounts an item that holds unsaved input", () => {
    renderPhase();
    const input = screen.getByLabelText("Budget");
    fireEvent.change(input, { target: { value: "7" } });
    const toggle = within(row("step-poc-proposal")).getByRole("button", {
      name: /^Self-check the PoC proposal ?\(not done\)$/,
    });
    fireEvent.click(toggle);
    expect(body("step-poc-proposal")).not.toBeVisible();
    expect(input).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Budget")).toBe(input);
    expect(input).toHaveValue(7);
  });
});

describe("checkpoints on the path", () => {
  it("shows an optional checkpoint as one muted line with its action under More", () => {
    renderPhase();
    const hub = row("checkpoint-hub-approval");
    expect(within(hub).getByText("Optional")).toBeVisible();
    expect(within(hub).queryByText(/^Decides:/)).toBeNull();
    expect(
      within(hub).queryByRole("button", { name: "Submit for decision" }),
    ).toBeNull();
    fireEvent.click(within(hub).getByRole("button", { name: "More" }));
    fireEvent.click(
      within(hub).getByRole("menuitem", { name: "Submit for decision" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("names what the decision rests on and opens the step that holds it", () => {
    renderPhase();
    fireEvent.click(
      within(row("checkpoint-way-forward")).getByRole("button", {
        name: "Way forward decision",
      }),
    );
    const line = within(body("checkpoint-way-forward")).getByText(
      /2 of 3 things this decision rests on are missing/,
    );
    const link = within(line).getByRole("link", {
      name: "Technology readiness level",
    });
    expect(link).toHaveAttribute("href", "#field-trl");
    expect(body("step-assess")).not.toBeVisible();
    fireEvent.click(link);
    expect(body("step-assess")).toBeVisible();
    expect(screen.getByLabelText("Technology readiness level")).toHaveFocus();
    expect(
      within(line).getByRole("link", { name: "PoC Proposal" }),
    ).toHaveAttribute("href", "#deliverable-poc-proposal-proposal");
  });

  it("gives a document of an earlier phase a slot under the checkpoint", async () => {
    const report = {
      kind: "deliverable" as const,
      key: "evaluation-report",
      label: "Evaluation Report",
      present: false,
      reason: "form" as const,
      phase_key: "idea",
      step_key: "measure",
      field_key: null,
    };
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [
          selfCheck,
          hubApproval,
          {
            ...wayForward,
            readiness: {
              ...wayForward.readiness!,
              items: [report],
              missing: [report],
              missing_count: 1,
              item_count: 1,
            },
          },
        ],
      },
    });
    const line = within(row("checkpoint-way-forward")).getByText(
      /1 of 1 thing this decision rests on is missing/,
    );
    const link = within(line).getByRole("link", {
      name: "Evaluation Report",
      hidden: true,
    });
    expect(link).toHaveAttribute(
      "href",
      "#deliverable-measure-evaluation-report",
    );
    expect(body("checkpoint-way-forward")).not.toBeVisible();
    fireEvent.click(link);
    expect(body("checkpoint-way-forward")).toBeVisible();
    const earlier = screen.getByRole("region", {
      name: "From an earlier phase",
    });
    const slot = row("deliverable-measure-evaluation-report");
    expect(earlier).toContainElement(slot);
    expect(within(slot).getByText("Needed")).toBeVisible();
    const input = within(slot).getByLabelText("Evaluation Report");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "https://example.org/r" } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(funnel.updateProjectStep).toHaveBeenCalledWith(
        "INN-0042",
        "measure",
        { deliverables: { "evaluation-report": "https://example.org/r" } },
      ),
    );
  });

  it("links the decide action of a waiting checkpoint to the decision page", () => {
    const waiting = openCheckpoint({ key: "way-forward" });
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [selfCheck, hubApproval, waiting],
      },
    });
    const line = row("checkpoint-way-forward");
    expect(within(line).getByText("Waiting for decision")).toBeVisible();
    expect(within(line).getByRole("link", { name: "Decide" })).toHaveAttribute(
      "href",
      "/projects/INN-0042/decide/way-forward",
    );
    expect(
      screen.queryByRole("button", { name: "Record decision" }),
    ).toBeNull();
  });

  it("keeps Record result in the dialog for a self-check", () => {
    renderPhase();
    fireEvent.click(
      within(row("checkpoint-poc-self-check")).getByRole("button", {
        name: "Record result",
      }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("collapses a passed checkpoint to one line and shows it on request", () => {
    const passed: CheckpointView = {
      ...selfCheck,
      passed: true,
      state: "passed",
      latest_decision: {
        ...makeDetail().decisions[0]!,
        decision_date: "2026-12-03",
        outcome_label: "Go",
      },
    };
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [passed, hubApproval, wayForward],
        path: path.map((i) =>
          i.key === "poc-self-check" ? { ...i, state: "done" } : i,
        ),
      },
    });
    const line = row("checkpoint-poc-self-check");
    expect(within(line).getByText(/Passed 3 Dec 2026/)).toBeVisible();
    expect(within(line).getAllByText("Go")[0]).toBeVisible();
    expect(body("checkpoint-poc-self-check")).not.toBeVisible();
    fireEvent.click(
      within(line).getByRole("button", { name: "Show PoC self-check" }),
    );
    expect(body("checkpoint-poc-self-check")).toBeVisible();
  });

  it("explains a checkpoint in a closed disclosure with its description", () => {
    renderPhase();
    const help = within(body("checkpoint-poc-self-check"))
      .getByText("How this checkpoint works")
      .closest("details")!;
    expect(help).not.toHaveAttribute("open");
    expect(
      within(help).getByText(
        "The team checks the proposal against five criteria.",
      ),
    ).toBeTruthy();
  });

  it("names the decider and the number of working days for an objection window", () => {
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [
          selfCheck,
          hubApproval,
          { ...wayForward, rule: "objection_window", wait_days: 3 },
        ],
      },
    });
    expect(
      within(row("checkpoint-way-forward")).getByText(
        "Can object: Decision board",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/objection window of 3 working days/),
    ).toBeInTheDocument();
  });

  it("labels the reviewer action for a window without questionnaire", () => {
    const base = phaseDetail();
    renderPhase({
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [
          selfCheck,
          hubApproval,
          openCheckpoint({
            key: "way-forward",
            rule: "objection_window",
            open_attempt: checkpointAttempt({
              review_mode: "window",
              can_review: true,
            }),
          }),
        ],
      },
    });
    expect(
      screen.getByRole("link", { name: "Review this submission" }),
    ).toBeVisible();
  });

  it("shows the no-team note to administrators only, with a link to Manage", () => {
    const unlinked: CheckpointView = {
      ...wayForward,
      deciders: [
        {
          ...authority({ bound: false, team: null, members: [] }),
          admin_hint: "team_not_linked",
        } as never,
      ],
    };
    const base = phaseDetail();
    const detail = {
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [selfCheck, hubApproval, unlinked],
      },
    };
    const { unmount } = renderPhase(detail);
    expect(screen.queryByText(/No team is linked yet/)).toBeNull();
    unmount();
    renderPhase({
      ...detail,
      permissions: { ...editorPermissions, is_admin: true },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Way forward decision" }),
    );
    expect(
      within(body("checkpoint-way-forward")).getByRole("link", {
        name: "Link a team in Manage, Teams",
      }),
    ).toHaveAttribute("href", "/manage/teams");
  });
});

describe("viewer modes", () => {
  function waitingDetail(permissions = readerPermissions) {
    const base = phaseDetail({
      permissions,
      field_values: { budget: 12, division: "grid" },
    });
    return {
      ...base,
      current_phase: {
        ...base.current_phase,
        checkpoints: [
          selfCheck,
          hubApproval,
          openCheckpoint({ key: "way-forward" }),
        ],
      },
    };
  }

  it("collapses the path to evidence lines for a decider", () => {
    renderPhase(waitingDetail());
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Mark done anyway/ }),
    ).toBeNull();
    const proposal = row("step-poc-proposal");
    expect(within(proposal).getByText("Grid Operations")).toBeVisible();
    expect(within(proposal).queryByText("PoC Proposal")).toBeNull();
    expect(
      within(row("step-explore")).getByRole("link", {
        name: "Exploration Assessment",
      }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Decide" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record result" })).toBeNull();
  });

  it("shows a reader the status only", () => {
    const base = phaseDetail({ permissions: readerPermissions });
    renderPhase(base);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByText("Not provided")).toBeNull();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Decide" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Other details" })).toBeNull();
    expect(screen.getByText("Run the PoC")).toBeVisible();
  });

  it("follows the viewer prop over the permission flags", () => {
    renderPhase(waitingDetail(editorPermissions), { viewer: "reader" });
    expect(screen.queryByLabelText("Budget")).toBeNull();
    expect(screen.queryByRole("link", { name: "Decide" })).toBeNull();
  });
});

describe("opening an item from elsewhere", () => {
  it("opens the item named by the URL hash", () => {
    renderPhase(phaseDetail(), { url: "/projects/INN-0042#step-explore" });
    expect(body("step-explore")).toBeVisible();
  });

  it("opens a collapsed checkpoint asked for by another part of the page", () => {
    renderPhase();
    expect(body("checkpoint-way-forward")).not.toBeVisible();
    act(() => revealPathItem("checkpoint-way-forward"));
    expect(body("checkpoint-way-forward")).toBeVisible();
  });

  it("opens the item that becomes current and closes the one that was", () => {
    const { rerender } = renderPhase();
    const next = phaseDetail();
    next.current_phase.path = path.map((i) =>
      i.key === "poc-proposal"
        ? { ...i, state: "done" }
        : i.key === "poc-self-check"
          ? { ...i, state: "current" }
          : i,
    );
    rerender(
      <MemoryRouter>
        <ProjectPhaseSection detail={next} apply={apply} />
      </MemoryRouter>,
    );
    expect(body("checkpoint-poc-self-check")).toBeVisible();
    expect(body("step-poc-proposal")).not.toBeVisible();
  });
});
