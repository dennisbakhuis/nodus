import { describe, expect, it } from "vitest";
import { elementApplies, layoutMethod } from "../../src/funnel/methodLayout";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

describe("layoutMethod", () => {
  const layout = layoutMethod(definition);

  it("positions every phase left to right with its steps", () => {
    expect(layout.phases).toHaveLength(definition.phases.length);
    const xs = layout.phases.map((p) => p.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    layout.phases.forEach((p, i) => {
      expect(p.steps).toHaveLength(definition.phases[i]?.steps?.length ?? 0);
      expect(Number.isFinite(p.x + p.y + p.width + p.height)).toBe(true);
    });
  });

  it("positions every checkpoint, after_step ones on the phase border", () => {
    const total = definition.phases.reduce(
      (n, p) => n + (p.checkpoints?.length ?? 0),
      0,
    );
    expect(layout.checkpoints).toHaveLength(total);
    for (const c of layout.checkpoints) {
      expect(Number.isFinite(c.x + c.y)).toBe(true);
      if (c.placement === "after_step") {
        const phase = layout.phases[c.phaseIndex];
        expect(c.x).toBe((phase?.x ?? 0) + (phase?.width ?? 0));
      }
    }
  });

  it("places every end state, completed right and stopped below", () => {
    expect(layout.endStates).toHaveLength(definition.end_states?.length ?? 0);
    const rightmost = Math.max(...layout.phases.map((p) => p.x + p.width));
    const bottom = Math.max(...layout.phases.map((p) => p.y + p.height));
    const done = layout.endStates.find((e) => e.kind === "completed");
    const stopped = layout.endStates.find((e) => e.kind === "stopped");
    expect(done?.x).toBeGreaterThan(rightmost);
    expect(stopped?.y).toBeGreaterThan(bottom);
  });

  it("draws return edges back to the target phase, below the phases", () => {
    const returns = layout.edges.filter((e) => e.kind === "return");
    expect(returns.length).toBeGreaterThanOrEqual(4);
    const bottom = Math.max(...layout.phases.map((p) => p.y + p.height));
    for (const edge of returns) {
      expect(edge.curve).toBe(true);
      expect(edge.points).toHaveLength(4);
      expect(edge.points[1]?.y).toBeGreaterThan(bottom);
    }
    const toIdeation = returns.find((e) => e.to === "phases.0");
    expect(toIdeation).toBeDefined();
  });

  it("draws advance, stop and complete edges", () => {
    const kinds = new Set(layout.edges.map((e) => e.kind));
    expect(kinds).toEqual(new Set(["advance", "return", "stop", "complete"]));
  });

  it("groups consecutive phases that share a group label", () => {
    expect(layout.groups.map((g) => g.label)).toEqual([
      "Innovation",
      "Delivery",
    ]);
  });
});

describe("elementApplies", () => {
  const withPaths: MethodDefinition = {
    ...definition,
    path_groups: [
      {
        key: "way_forward",
        label: "Way forward",
        paths: [
          { key: "build", label: "Build" },
          { key: "buy", label: "Buy" },
        ],
      },
    ],
  };

  it("shows everything when nothing is chosen", () => {
    expect(elementApplies({ paths: ["build"] }, withPaths, { paths: {} })).toBe(
      true,
    );
  });

  it("limits path-bound elements to the chosen path", () => {
    const chosen = { paths: { way_forward: "buy" } };
    expect(elementApplies({ paths: ["build"] }, withPaths, chosen)).toBe(false);
    expect(elementApplies({ paths: ["buy"] }, withPaths, chosen)).toBe(true);
    expect(elementApplies({}, withPaths, chosen)).toBe(true);
  });

  it("filters by track", () => {
    expect(elementApplies({ tracks: ["a"] }, withPaths, { track: "b" })).toBe(
      false,
    );
    expect(elementApplies({ tracks: ["a"] }, withPaths, { track: "a" })).toBe(
      true,
    );
  });
});
