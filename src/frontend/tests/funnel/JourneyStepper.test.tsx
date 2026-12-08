import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import {
  JourneyStepper,
  gateWho,
  journeySummary,
} from "../../src/funnel/JourneyStepper";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import type {
  CheckpointBrief,
  ProjectPhaseInfo,
} from "../../src/funnel/projectTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const teamCheckpoint: CheckpointBrief = {
  key: "pilot-review",
  label: "Pilot review",
  rule: "team_records",
  deciders: [],
  has_assessment: false,
};
const boardCheckpoint: CheckpointBrief = {
  key: "board",
  label: "Board decision",
  rule: "authority_decides",
  deciders: ["Decision board"],
  has_assessment: false,
};

const definition = bundled as unknown as MethodDefinition;
const phases: ProjectPhaseInfo[] = definition.phases.map((p, index) => {
  const closing = (p.checkpoints ?? []).find(
    (c) => c.position === undefined || c.position === "phase_end",
  );
  return {
    key: p.key,
    label: p.label,
    group: p.group ?? null,
    index,
    left_at: p.key === "ideation" ? "2026-10-10" : null,
    end_checkpoint: closing
      ? {
          key: closing.key,
          label: closing.label,
          rule: closing.rule,
          deciders: (closing.authorities ?? []).map(
            (key) =>
              definition.authorities?.find((a) => a.key === key)?.label ?? key,
          ),
          has_assessment: false,
        }
      : null,
  };
});

function renderStepper(
  overrides: Partial<Parameters<typeof JourneyStepper>[0]> = {},
) {
  return render(
    <MemoryRouter>
      <JourneyStepper
        phases={phases}
        currentKey="exploration"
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
    expect(items[0]!.querySelector("svg:not([data-rule])")).not.toBeNull();
    expect(items[2]!.querySelector("svg:not([data-rule])")).toBeNull();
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
        "Phase 2 of 5, 0 of 5 steps done, next: Pilot review (your team)",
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
      "Phase 1 of 5, 1 of 1 step done, next: Board decision (Decision board)",
    );
    expect(journeySummary({ position: 5, total: 5, status: "completed" })).toBe(
      "Completed, all 5 phases done",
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
  });

  it("names who decides a closing checkpoint in a few words", () => {
    expect(gateWho(teamCheckpoint)).toBe("Your team");
    expect(gateWho(boardCheckpoint)).toBe("Decision board");
    expect(gateWho({ ...boardCheckpoint, deciders: [] })).toBe(
      "the decision-maker",
    );
  });
});
