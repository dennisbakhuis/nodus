import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HowThisWorks,
  JourneyStepper,
  journeySummary,
  phaseEndCheckpoint,
} from "../../src/funnel/JourneyStepper";
import { PhaseBar, deciderText } from "../../src/funnel/PhaseBar";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import type { ProjectPhaseInfo } from "../../src/funnel/projectTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";
import { boardCheckpoint, makeDetail, teamCheckpoint } from "./ProjectFixtures";

const definition = bundled as unknown as MethodDefinition;
const phases: ProjectPhaseInfo[] = definition.phases.map((p, index) => ({
  key: p.key,
  label: p.label,
  group: p.group ?? null,
  index,
}));
const decisions = [
  {
    ...makeDetail().decisions[0]!,
    phase_before: "ideation",
    phase_after: "exploration",
    decision_date: "2026-10-10",
  },
];

function renderStepper(
  overrides: Partial<Parameters<typeof JourneyStepper>[0]> = {},
) {
  return render(
    <MemoryRouter>
      <JourneyStepper
        phases={phases}
        currentKey="exploration"
        decisions={decisions}
        definition={definition}
        status="active"
        steps={{ done: 0, total: 5 }}
        nextCheckpoint={teamCheckpoint}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

describe("JourneyStepper", () => {
  it("numbers the phases, ticks done ones with their date and marks the current", () => {
    renderStepper();
    const list = screen.getByRole("list", { name: "Phases" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveAttribute("data-state", "done");
    expect(within(items[0]!).getByText("✓")).toBeInTheDocument();
    expect(within(items[0]!).getByText("Done 10 Oct 2026")).toBeInTheDocument();
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(within(items[1]!).getByText("Current")).toBeInTheDocument();
    expect(items[2]).toHaveAttribute("data-state", "upcoming");
    expect(within(items[2]!).getByText("3")).toBeInTheDocument();
  });

  it("shows the closing checkpoint and who decides between phases", () => {
    renderStepper();
    const items = within(
      screen.getByRole("list", { name: "Phases" }),
    ).getAllByRole("listitem");
    expect(items[0]!.querySelector("svg[data-rule]")).toHaveAttribute(
      "data-rule",
      "authority_decides",
    );
    expect(items[0]).toHaveTextContent("Business owner");
    expect(items[1]).toHaveTextContent("Decision board");
    expect(items[2]).toHaveTextContent("Your team");
    expect(items[4]!.querySelector("svg[data-rule]")).toBeNull();
  });

  it("writes one summary line", () => {
    renderStepper();
    expect(
      screen.getByText(
        "Phase 2 of 5 · 0 of 5 steps done · next: Pilot review (your team)",
      ),
    ).toBeInTheDocument();
    expect(
      journeySummary({
        position: 1,
        total: 5,
        status: "active",
        steps: { done: 1, total: 1 },
        nextCheckpoint: boardCheckpoint,
      }),
    ).toBe(
      "Phase 1 of 5 · 1 of 1 step done · next: Board decision (Decision board)",
    );
    expect(journeySummary({ position: 5, total: 5, status: "completed" })).toBe(
      "Completed · all 5 phases done",
    );
    expect(journeySummary({ position: 2, total: 5, status: "stopped" })).toBe(
      "Stopped in phase 2 of 5",
    );
  });

  it("opens the phase description in a popover by click and closes it with Escape", () => {
    const withHelp: MethodDefinition = {
      ...definition,
      phases: definition.phases.map((p) =>
        p.key === "evaluation" ? { ...p, help: "Ask the **run team**." } : p,
      ),
    };
    renderStepper({ definition: withHelp });
    const button = screen.getByRole("button", { name: /Phase 4 of 5/ });
    expect(button).not.toHaveAttribute("title");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("region", { name: "About Evaluation" });
    expect(panel).toHaveTextContent("Phase 4 of 5: Evaluation");
    expect(within(panel).getByText("run team").tagName).toBe("STRONG");
    expect(panel).toHaveTextContent(
      /Ends with Scale-up decision: Decision board/,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("region", { name: "About Evaluation" }),
    ).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("marks a held project and works without the definition", () => {
    renderStepper({ status: "on_hold", definition: null });
    const current = screen
      .getByRole("list", { name: "Phases" })
      .querySelector('[aria-current="step"]');
    expect(current).toHaveAttribute("data-status", "on_hold");
    expect(current).toHaveTextContent("On hold");
    expect(document.querySelector("svg[data-rule]")).toBeNull();
  });

  it("finds the phase-end checkpoint for the project's track", () => {
    const tracked: MethodDefinition = {
      ...definition,
      phases: [
        {
          key: "p",
          label: "P",
          checkpoints: [
            { key: "a", label: "A", rule: "team_records", tracks: ["x"] },
            { key: "b", label: "B", rule: "authority_decides", tracks: ["y"] },
          ],
        },
      ],
    };
    expect(phaseEndCheckpoint(tracked, "p", "y")?.key).toBe("b");
    expect(phaseEndCheckpoint(tracked, "p", "x")?.key).toBe("a");
  });
});

describe("PhaseBar", () => {
  it("still renders the stepper and words who decides", () => {
    render(
      <MemoryRouter>
        <PhaseBar
          phases={phases}
          currentKey="ideation"
          decisions={[]}
          nextCheckpoint={null}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("list", { name: "Phases" })).toBeInTheDocument();
    expect(deciderText(teamCheckpoint)).toBe("Your team checks this itself");
    expect(deciderText(boardCheckpoint)).toBe("Decided by Decision board");
    expect(deciderText({ ...boardCheckpoint, authorities: [] })).toBe(
      "Decided by the decision-maker",
    );
  });
});

describe("HowThisWorks", () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("explains five ideas, links to the overview and stays hidden once dismissed", () => {
    const { unmount } = render(
      <MemoryRouter>
        <HowThisWorks />
      </MemoryRouter>,
    );
    const strip = screen.getByRole("complementary", { name: "How this works" });
    expect(within(strip).getAllByRole("listitem")).toHaveLength(5);
    for (const term of [
      "Phase",
      "Step",
      "Checkpoint",
      "Self-assessment",
      "Decision",
    ]) {
      expect(within(strip).getByText(term)).toBeInTheDocument();
    }
    expect(
      within(strip).getByRole("link", { name: "Read how the process works" }),
    ).toHaveAttribute("href", "/projects/method");
    fireEvent.click(within(strip).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    unmount();
    render(
      <MemoryRouter>
        <HowThisWorks />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});
