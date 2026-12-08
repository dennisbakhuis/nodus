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

  it("draws return edges below the phases, back to the target phase", () => {
    const returns = layout.edges.filter((e) => e.kind === "return");
    expect(returns.length).toBeGreaterThanOrEqual(4);
    const bottom = Math.max(...layout.phases.map((p) => p.y + p.height));
    for (const edge of returns) {
      const depth = Math.max(...edge.points.map((p) => p.y));
      expect(depth).toBeGreaterThan(bottom);
      expect(edge.labelAt.y).toBe(depth);
    }
    const toIdeation = returns.find((e) => e.to === "phases.0");
    expect(toIdeation).toBeDefined();
  });

  it("keeps return edges out of every phase rectangle", () => {
    const returns = layout.edges.filter((e) => e.kind === "return");
    for (const edge of returns) {
      for (let i = 1; i < edge.points.length; i += 1) {
        const a = edge.points[i - 1] as { x: number; y: number };
        const b = edge.points[i] as { x: number; y: number };
        for (const phase of layout.phases) {
          const xs = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
          const ys = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
          const overlapsX =
            (xs[0] as number) < phase.x + phase.width - 0.5 &&
            (xs[1] as number) > phase.x + 0.5;
          const overlapsY =
            (ys[0] as number) < phase.y + phase.height - 0.5 &&
            (ys[1] as number) > phase.y + 0.5;
          expect(
            overlapsX && overlapsY,
            `${edge.id} crosses ${phase.key}`,
          ).toBe(false);
        }
      }
    }
  });

  it("lays path-limited steps of one group out as separate lanes", () => {
    const demo = layout.phases.find((p) => p.key === "demonstration");
    expect(demo?.branches).toHaveLength(1);
    const branch = demo?.branches[0];
    expect(branch?.groupKey).toBe("way_forward");
    expect(branch?.lanes.map((l) => l.pathKey)).toEqual([
      "build",
      "buy",
      "partner",
    ]);
    const xs = branch?.lanes.map((l) => l.x) ?? [];
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(new Set(xs).size).toBe(3);
    const laneSteps = demo?.steps.filter((s) => s.lane) ?? [];
    expect(laneSteps.map((s) => s.lane)).toEqual(["build", "buy", "partner"]);
    expect(new Set(laneSteps.map((s) => s.x)).size).toBe(3);
    const right = (demo?.x ?? 0) + (demo?.width ?? 0);
    for (const step of laneSteps) {
      expect(step.x + step.width).toBeLessThanOrEqual(right);
    }
  });

  it("keeps a single path-limited step in the normal list", () => {
    const single: MethodDefinition = {
      ...definition,
      phases: definition.phases.map((p) =>
        p.key === "demonstration"
          ? {
              ...p,
              steps: (p.steps ?? []).map((s) =>
                s.key === "select-supplier" || s.key === "agree-partnership"
                  ? { ...s, paths: undefined }
                  : s,
              ),
            }
          : p,
      ),
    };
    const demo = layoutMethod(single).phases.find(
      (p) => p.key === "demonstration",
    );
    expect(demo?.branches).toHaveLength(0);
    expect(demo?.steps.every((s) => s.lane === null)).toBe(true);
  });

  it("fans the checkpoint that sets a path out into one arrow per path", () => {
    const fan = layout.edges.filter(
      (e) => e.kind === "advance" && e.setsPath !== null,
    );
    expect(fan.map((e) => e.setsPath)).toEqual(["build", "buy", "partner"]);
    expect(fan.map((e) => e.label)).toEqual(["Build", "Buy", "Partner"]);
    expect(new Set(fan.map((e) => e.from)).size).toBe(1);
    const ys = fan.map((e) => e.points[e.points.length - 1]?.y ?? 0);
    expect(new Set(ys).size).toBe(3);
    const demo = layout.phases.find((p) => p.key === "demonstration");
    for (const edge of fan) {
      expect(edge.to).toBe(demo?.path);
      expect(edge.points[edge.points.length - 1]?.x).toBe(demo?.x);
    }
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
