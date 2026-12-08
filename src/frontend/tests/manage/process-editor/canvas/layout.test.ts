import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  editorLayout,
  type Box,
} from "../../../../src/manage/process-editor/canvas/layout";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;
const layout = editorLayout(def);

function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

describe("editorLayout", () => {
  it("gives every step room for a two-line label", () => {
    for (const phase of layout.phases) {
      for (const step of phase.steps) {
        expect(step.height).toBeGreaterThanOrEqual(44);
        expect(step.width).toBeGreaterThanOrEqual(step.lane ? 120 : 250);
      }
    }
  });

  it("puts a checkpoint after a step in its own row below that step", () => {
    const exploration = layout.phases[1]!;
    const proposal = exploration.steps.find((s) => s.key === "poc-proposal")!;
    const rows = layout.checkpoints.filter(
      (c) => c.phaseIndex === 1 && c.placement === "after_step",
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.box.y).toBeGreaterThanOrEqual(proposal.y + proposal.height);
      expect(row.box.x + row.box.width).toBeLessThanOrEqual(
        exploration.x + exploration.width,
      );
    }
  });

  it("lets no step, checkpoint or end state overlap another", () => {
    const boxes: { id: string; box: Box }[] = [
      ...layout.phases.flatMap((p) =>
        p.steps.map((s) => ({ id: `step:${s.key}`, box: s as Box })),
      ),
      ...layout.checkpoints.map((c) => ({ id: `cp:${c.key}`, box: c.box })),
      ...layout.endStates.map((e) => ({ id: `end:${e.key}`, box: e as Box })),
    ];
    for (const [n, a] of boxes.entries()) {
      for (const b of boxes.slice(n + 1)) {
        expect(overlaps(a.box, b.box), `${a.id} and ${b.id}`).toBe(false);
      }
    }
  });

  it("keeps checkpoints at a phase end between the phases", () => {
    for (const cp of layout.checkpoints) {
      for (const phase of layout.phases) {
        if (cp.placement === "after_step" && phase.index === cp.phaseIndex) {
          continue;
        }
        expect(overlaps(cp.box, phase), `${cp.key} and ${phase.key}`).toBe(
          false,
        );
      }
    }
  });
});
