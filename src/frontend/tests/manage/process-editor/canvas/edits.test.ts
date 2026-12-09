import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  canDuplicate,
  duplicateNode,
  insertAt,
  nameNewNode,
  renameNode,
} from "../../../../src/manage/process-editor/canvas/edits";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;

function ok(result: ReturnType<typeof insertAt>) {
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe("insertAt", () => {
  it("puts a new step right after a step", () => {
    const result = ok(insertAt(def, "ideation", "define-problem", "step"));
    const steps = result.definition.phases[0]?.steps ?? [];
    expect(steps.map((s) => s.key).slice(0, 3)).toEqual([
      "define-problem",
      "new-step",
      "strategic-relevance",
    ]);
    expect(result.select).toBe("step:new-step");
  });

  it("puts a new step at the end of the phase", () => {
    const result = ok(insertAt(def, "ideation", null, "step"));
    const steps = result.definition.phases[0]?.steps ?? [];
    expect(steps[steps.length - 1]?.label).toBe("New step");
  });

  it("places a checkpoint after the step it was added to", () => {
    const result = ok(
      insertAt(def, "evaluation", "evaluate-pilot", "decision"),
    );
    const added = result.definition.phases[3]?.checkpoints?.at(-1);
    expect(added?.rule).toBe("authority_decides");
    expect(added?.position).toEqual({ after_step: "evaluate-pilot" });
    expect(result.select).toBe(`cp:${added?.key}`);
  });

  it("refuses a step that is gone", () => {
    expect(insertAt(def, "ideation", "nope", "step").ok).toBe(false);
    expect(insertAt(def, "nope", null, "step").ok).toBe(false);
  });
});

describe("duplicateNode", () => {
  it("copies a step after itself with new keys for its deliverables", () => {
    const result = ok(duplicateNode(def, "step:define-problem"));
    const steps = result.definition.phases[0]?.steps ?? [];
    const original = steps[0];
    const copy = steps[1];
    expect(copy?.label).toBe(`${original?.label} (copy)`);
    expect(copy?.key).not.toBe(original?.key);
    expect(copy?.deliverables).toHaveLength(
      original?.deliverables?.length ?? 0,
    );
    expect(copy?.deliverables?.[0]?.key).not.toBe(
      original?.deliverables?.[0]?.key,
    );
    expect(def.phases[0]?.steps).toHaveLength(4);
  });

  it("copies a checkpoint at the same place", () => {
    const result = ok(duplicateNode(def, "cp:poc-self-check"));
    const cps = result.definition.phases[1]?.checkpoints ?? [];
    expect(cps[1]?.label).toBe("Proof-of-concept self-check (copy)");
    expect(cps[1]?.position).toEqual(cps[0]?.position);
    expect(cps[1]?.outcomes).toEqual(cps[0]?.outcomes);
  });

  it("only duplicates steps and checkpoints", () => {
    expect(canDuplicate("phase:ideation")).toBe(false);
    expect(canDuplicate("step:x")).toBe(true);
    expect(duplicateNode(def, "phase:ideation").ok).toBe(false);
  });
});

describe("renameNode", () => {
  it("renames each kind of node and keeps its key", () => {
    const phase = renameNode(def, "phase:ideation", "Ideas");
    expect(phase.phases[0]?.label).toBe("Ideas");
    const step = renameNode(def, "step:define-problem", " Frame it ");
    expect(step.phases[0]?.steps?.[0]).toMatchObject({
      key: "define-problem",
      label: "Frame it",
    });
    const cp = renameNode(def, "cp:ideation-decision", "Go or stop");
    expect(cp.phases[0]?.checkpoints?.[0]?.label).toBe("Go or stop");
    const end = renameNode(def, "end:stopped", "Halted");
    expect(end.end_states?.find((e) => e.key === "stopped")?.label).toBe(
      "Halted",
    );
  });

  it("ignores an empty name", () => {
    expect(renameNode(def, "phase:ideation", "  ")).toBe(def);
  });
});

describe("renameNode without a change", () => {
  it("keeps the definition when the name is the same", () => {
    expect(renameNode(def, "phase:ideation", "Ideation")).toBe(def);
  });
});

describe("nameNewNode", () => {
  it("lets the key of a new step follow its first name", () => {
    const added = ok(insertAt(def, "ideation", null, "step"));
    const named = nameNewNode(
      added.definition,
      "step:new-step",
      "Talk to users",
    );
    const step = named.definition.phases[0]?.steps?.at(-1);
    expect(step).toMatchObject({
      key: "talk-to-users",
      label: "Talk to users",
    });
    expect(named.id).toBe("step:talk-to-users");
  });

  it("keeps a key that is already in use unique", () => {
    const added = ok(insertAt(def, "ideation", null, "step"));
    const named = nameNewNode(
      added.definition,
      "step:new-step",
      "Define problem",
    );
    expect(named.id).toBe("step:define-problem-2");
  });

  it("leaves the key alone once something refers to the element", () => {
    const phase = def.phases[1];
    if (!phase) throw new Error("fixture has no second phase");
    const mentioned = structuredClone(def);
    mentioned.phases[0]?.steps?.push({
      key: "note",
      label: "Note",
      description: phase.key,
    });
    const named = nameNewNode(mentioned, `phase:${phase.key}`, "Renamed");
    expect(named.id).toBe(`phase:${phase.key}`);
    expect(named.definition.phases[1]?.label).toBe("Renamed");
  });
});
