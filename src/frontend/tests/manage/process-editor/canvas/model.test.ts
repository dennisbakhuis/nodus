import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  buildCanvas,
  flowOrder,
  parseNodeId,
  removalFor,
  selectionForPath,
} from "../../../../src/manage/process-editor/canvas/model";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;
const { nodes, edges, layout } = buildCanvas(def);
const ofType = (t: string) => nodes.filter((n) => n.type === t);

describe("buildCanvas", () => {
  it("makes a node per phase, step, checkpoint and end state", () => {
    expect(ofType("phase")).toHaveLength(5);
    expect(ofType("step")).toHaveLength(
      def.phases.reduce((n, p) => n + (p.steps?.length ?? 0), 0),
    );
    expect(ofType("checkpoint")).toHaveLength(9);
    expect(ofType("end")).toHaveLength(2);
  });

  it("lays phases out left to right in order", () => {
    const xs = ofType("phase").map((n) => n.position.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(ofType("phase").map((n) => n.data.key)).toEqual(
      def.phases.map((p) => p.key),
    );
  });

  it("puts steps inside their phase with relative positions", () => {
    for (const step of ofType("step")) {
      const phase = def.phases.find((p) =>
        p.steps?.some((s) => s.key === step.data.key),
      );
      expect(step.parentId).toBe(`phase:${phase?.key}`);
      expect(step.position.x).toBeGreaterThanOrEqual(0);
    }
  });

  it("draws the three path lanes of the demonstration phase", () => {
    const lanes = ofType("lane");
    expect(lanes.map((l) => l.parentId)).toEqual([
      "phase:demonstration",
      "phase:demonstration",
      "phase:demonstration",
    ]);
    expect(lanes.map((l) => l.data.label)).toEqual([
      "Way forward: Build",
      "Way forward: Buy",
      "Way forward: Partner",
    ]);
  });

  it("derives one edge per outcome with an arrow, by kind", () => {
    const kinds = (k: string) => edges.filter((e) => e.data?.kind === k).length;
    expect(kinds("return")).toBe(4);
    expect(kinds("complete")).toBe(1);
    expect(kinds("stop")).toBe(9);
    expect(kinds("link")).toBe(9);
    expect(kinds("advance")).toBeGreaterThanOrEqual(4);
  });

  it("targets earlier phases with return edges, dashed and labelled", () => {
    const returns = edges.filter((e) => e.data?.kind === "return");
    for (const edge of returns) {
      const from = def.phases.findIndex((p) => p.key === edge.data?.phaseKey);
      const to = def.phases.findIndex((p) => `phase:${p.key}` === edge.target);
      expect(to).toBeLessThan(from);
      expect(edge.style?.strokeDasharray).toBeTruthy();
      expect(edge.label).toBeTruthy();
    }
  });

  it("labels a forward arrow that sets a route with the route", () => {
    const fan = edges.filter(
      (e) =>
        e.source === "cp:exploration-decision" && e.data?.kind === "advance",
    );
    expect(fan.map((e) => e.label)).toEqual([
      "Go to Demonstration",
      "Build",
      "Buy",
      "Partner",
    ]);
    expect(new Set(fan.map((e) => e.targetHandle)).size).toBe(4);
    expect(fan.map((e) => e.sourceHandle)).toEqual(
      fan.map((e) => e.targetHandle),
    );
  });

  it("lists the outcomes that leave the forward flow on the checkpoint", () => {
    const data = nodes.find((n) => n.id === "cp:ideation-decision")?.data;
    expect(data?.exits?.map((e) => e.effect)).toEqual(["hold", "stop"]);
  });

  it("sends stop and complete outcomes to end states", () => {
    for (const edge of edges.filter(
      (e) => e.data?.kind === "stop" || e.data?.kind === "complete",
    )) {
      expect(edge.target).toMatch(/^end:/);
    }
  });

  it("does not draw an advance edge from a checkpoint after a step", () => {
    const after = edges.filter(
      (e) => e.source === "cp:poc-self-check" && e.data?.kind === "advance",
    );
    expect(after).toHaveLength(0);
  });

  it("keeps the layout it was built from", () => {
    expect(layout.phases).toHaveLength(5);
  });
});

describe("flowOrder", () => {
  it("lists phases with their steps and checkpoints in the order met", () => {
    const order = flowOrder(def);
    expect(order[0]).toBe("phase:ideation");
    expect(order.indexOf("step:poc-proposal")).toBeLessThan(
      order.indexOf("cp:poc-self-check"),
    );
    expect(order.at(-1)).toMatch(/^end:/);
  });
});

describe("selectionForPath", () => {
  it("maps issue paths to nodes and edges", () => {
    expect(selectionForPath(def, "phases.1")).toEqual({
      type: "node",
      id: "phase:exploration",
    });
    expect(selectionForPath(def, "phases.0.steps.0.label")?.id).toMatch(
      /^step:/,
    );
    expect(selectionForPath(def, "phases.0.checkpoints.0.rule")).toEqual({
      type: "node",
      id: "cp:ideation-decision",
    });
    const outcome = selectionForPath(def, "phases.0.checkpoints.0.outcomes.0");
    expect(outcome?.type).toBe("edge");
    expect(selectionForPath(def, "end_states.0")?.id).toMatch(/^end:/);
    expect(selectionForPath(def, "settings.item_word")).toBeNull();
  });
});

describe("removalFor", () => {
  it("resolves the list, key and name to remove", () => {
    expect(
      removalFor(def, { type: "node", id: "phase:ideation" })?.ref,
    ).toEqual(["phases"]);
    expect(
      removalFor(def, { type: "node", id: "cp:ideation-decision" })?.ref,
    ).toEqual(["phases", "ideation", "checkpoints"]);
    const edge = edges.find((e) => e.data?.kind === "return");
    const removal = removalFor(def, { type: "edge", id: edge?.id ?? "" });
    expect(removal?.ref.at(-1)).toBe("outcomes");
    expect(removalFor(def, null)).toBeNull();
  });

  it("parses node ids", () => {
    expect(parseNodeId("cp:x")).toEqual({ kind: "checkpoint", key: "x" });
    expect(parseNodeId("lane:a")).toBeNull();
  });
});
