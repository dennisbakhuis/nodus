import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  changeMarks,
  dimmedNodes,
  highlightOptions,
  issueCounts,
  issueWords,
  parseHighlight,
} from "../../../../src/manage/process-editor/canvas/annotate";
import {
  buildCanvas,
  describeNode,
} from "../../../../src/manage/process-editor/canvas/model";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;

describe("issueCounts", () => {
  it("counts issues on the node they point at, outcomes on their checkpoint", () => {
    const counts = issueCounts(def, [
      { severity: "error", code: "a", message: "", path: "phases.0" },
      { severity: "warning", code: "b", message: "", path: "phases.0.help" },
      {
        severity: "error",
        code: "c",
        message: "",
        path: "phases.0.checkpoints.0.outcomes.0",
      },
      { severity: "error", code: "d", message: "", path: "phases.0.raci" },
      { severity: "error", code: "e", message: "", path: "fields.0" },
    ]);
    expect(counts.get("phase:ideation")).toEqual({ errors: 1, warnings: 1 });
    expect(counts.get("cp:ideation-decision")).toEqual({
      errors: 1,
      warnings: 0,
    });
    expect(counts.size).toBe(2);
  });

  it("says a count in words", () => {
    expect(issueWords({ errors: 2, warnings: 1 })).toBe("2 errors, 1 warning");
    expect(issueWords({ errors: 0, warnings: 3 })).toBe("3 warnings");
  });
});

describe("changeMarks", () => {
  it("marks added elements as new and edited ones as changed", () => {
    const marks = changeMarks([
      {
        kind: "phase_added",
        path: "phases.pilot",
        breaking: false,
        message: "",
      },
      {
        kind: "text_changed",
        path: "phases.ideation.label",
        breaking: false,
        message: "",
      },
      {
        kind: "step_added",
        path: "phases.ideation.steps.extra",
        breaking: false,
        message: "",
      },
      {
        kind: "deliverable_added",
        path: "phases.ideation.steps.define-problem.deliverables.x",
        breaking: false,
        message: "",
      },
      {
        kind: "outcome_changed",
        path: "phases.ideation.checkpoints.ideation-decision.outcomes.go",
        breaking: true,
        message: "",
      },
      {
        kind: "end_state_added",
        path: "end_states.parked",
        breaking: false,
        message: "",
      },
      {
        kind: "step_removed",
        path: "phases.ideation.steps.gone",
        breaking: false,
        message: "",
      },
      { kind: "phases_reordered", path: "phases", breaking: true, message: "" },
    ]);
    expect(Object.fromEntries(marks)).toEqual({
      "phase:pilot": "new",
      "phase:ideation": "changed",
      "step:extra": "new",
      "step:define-problem": "changed",
      "cp:ideation-decision": "changed",
      "end:parked": "new",
    });
  });
});

describe("track and route filter", () => {
  it("offers the routes of the method", () => {
    const options = highlightOptions(def);
    expect(options.map((o) => o.value)).toEqual([
      "path:way_forward:build",
      "path:way_forward:buy",
      "path:way_forward:partner",
    ]);
    expect(options[0]?.label).toBe("Route: Way forward: Build");
  });

  it("dims the steps of the other routes only", () => {
    const dimmed = dimmedNodes(def, parseHighlight("path:way_forward:buy"));
    expect([...dimmed].sort()).toEqual([
      "step:agree-partnership",
      "step:build-prototype",
    ]);
    expect(dimmedNodes(def, parseHighlight(""))).toEqual(new Set());
  });
});

describe("node data", () => {
  it("says who decides and which self-assessment a checkpoint asks", () => {
    const { nodes } = buildCanvas(def);
    const check = nodes.find(
      (n) => n.id === "cp:architecture-security-check",
    )?.data;
    expect(check?.assessments).toEqual([
      "Architecture and security self-assessment",
    ]);
    expect(check?.deciders).toBe("Passes if safe");
    const decision = nodes.find((n) => n.id === "cp:ideation-decision")?.data;
    expect(decision?.deciders).toBe("Business owner");
    const step = nodes.find((n) => n.id === "step:build-prototype")?.data;
    expect(step?.restricted).toBe("Only for route Build");
    expect(
      describeNode({
        ...decision!,
        issues: { errors: 1, warnings: 0 },
        change: "new",
      }),
    ).toBe(
      "Checkpoint C1: Ideation decision. An authority decides. Decided by: Business owner. 1 error. New since the published version",
    );
  });
});
