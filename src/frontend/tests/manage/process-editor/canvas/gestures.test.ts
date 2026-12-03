import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  addAtSelection,
  connectCheckpoint,
  dropBlock,
  dropPhase,
  dropStep,
  hitTest,
  paletteItems,
} from "../../../../src/manage/process-editor/canvas/gestures";
import { buildCanvas } from "../../../../src/manage/process-editor/canvas/model";
import { moveStepToPhase } from "../../../../src/manage/process-editor/operations";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;
const { layout } = buildCanvas(def);

function centre(r: { x: number; y: number; width: number; height: number }) {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

function ok(result: ReturnType<typeof dropBlock>): MethodDefinition {
  if (!result.ok) throw new Error(result.reason);
  return result.definition;
}

const keys = (d: MethodDefinition, phase: string) =>
  d.phases.find((p) => p.key === phase)?.steps?.map((s) => s.key) ?? [];

describe("hitTest", () => {
  it("finds the step, phase, checkpoint and end state under a point", () => {
    const phase = layout.phases[0]!;
    const step = phase.steps[1]!;
    expect(hitTest(layout, centre(step))).toEqual({
      kind: "step",
      phaseKey: phase.key,
      stepKey: step.key,
    });
    expect(hitTest(layout, { x: phase.x + 2, y: phase.y + 2 })).toEqual({
      kind: "phase",
      phaseKey: phase.key,
    });
    const end = layout.endStates[0]!;
    expect(hitTest(layout, centre(end))).toEqual({ kind: "end", key: end.key });
    expect(hitTest(layout, { x: -5000, y: -5000 })).toBeNull();
  });
});

describe("dropBlock", () => {
  it("inserts a phase between the phases left and right of the point", () => {
    const a = layout.phases[1]!;
    const b = layout.phases[2]!;
    const next = ok(
      dropBlock(def, layout, "phase", { x: (a.x + a.width + b.x) / 2, y: 0 }),
    );
    expect(next.phases).toHaveLength(6);
    expect(next.phases[2]?.label).toBe("New phase");
  });

  it("adds a step to a phase at the drop height", () => {
    const phase = layout.phases[0]!;
    const first = phase.steps[0]!;
    const result = dropBlock(def, layout, "step", {
      x: first.x + 5,
      y: first.y + first.height + 2,
    });
    const next = ok(result);
    const list = keys(next, phase.key);
    expect(list[1]).toBe("new-step");
    expect(list).toHaveLength(phase.steps.length + 1);
    expect(result.ok && result.select).toBe("step:new-step");
  });

  it("refuses a step dropped on nothing", () => {
    const result = dropBlock(def, layout, "step", { x: -5000, y: -5000 });
    expect(result).toEqual({ ok: false, reason: "Drop a step on a phase." });
  });

  it("makes a checkpoint dropped on a step an after-step checkpoint", () => {
    const step = layout.phases[0]!.steps[0]!;
    const next = ok(dropBlock(def, layout, "decision", centre(step)));
    const added = next.phases[0]?.checkpoints?.find(
      (c) => c.key === "decision",
    );
    expect(added?.position).toEqual({ after_step: step.key });
  });

  it("makes a checkpoint dropped on a phase a phase-end checkpoint", () => {
    const phase = layout.phases[3]!;
    const next = ok(
      dropBlock(def, layout, "self-check", { x: phase.x + 2, y: phase.y + 2 }),
    );
    const added = next.phases[3]?.checkpoints?.find(
      (c) => c.key === "self-check",
    );
    expect(added?.position).toBe("phase_end");
  });

  it("treats the area right of a phase as its end", () => {
    const phase = layout.phases[3]!;
    const next = ok(
      dropBlock(def, layout, "notify-wait", {
        x: phase.x + phase.width + 30,
        y: phase.y + phase.height / 2,
      }),
    );
    expect(
      next.phases[3]?.checkpoints?.some((c) => c.key === "notify-and-wait"),
    ).toBe(true);
  });

  it("refuses a checkpoint dropped on nothing", () => {
    const result = dropBlock(def, layout, "decision", { x: -5000, y: 0 });
    expect(result.ok).toBe(false);
  });

  it("adds an end state of the chosen kind anywhere", () => {
    const next = ok(dropBlock(def, layout, "end-completed", { x: 0, y: 0 }));
    expect(next.end_states?.at(-1)?.kind).toBe("completed");
  });
});

describe("addAtSelection", () => {
  it("adds a step to the phase of the selected step", () => {
    const result = addAtSelection(def, layout, "step", "step:poc-proposal");
    expect(keys(ok(result), "exploration")).toContain("new-step");
  });

  it("adds a checkpoint after a selected step", () => {
    const next = ok(
      addAtSelection(def, layout, "decision", "step:poc-proposal"),
    );
    expect(
      next.phases.some((p) => p.checkpoints?.some((c) => c.key === "decision")),
    ).toBe(true);
  });

  it("asks for a phase when none is selected", () => {
    expect(addAtSelection(def, layout, "step", null).ok).toBe(false);
  });

  it("adds a phase after the selected phase", () => {
    const next = ok(addAtSelection(def, layout, "phase", "phase:ideation"));
    expect(next.phases[1]?.label).toBe("New phase");
  });
});

describe("dropStep", () => {
  it("reorders a step within its phase", () => {
    const phase = layout.phases[0]!;
    const first = phase.steps[0]!;
    const last = phase.steps.at(-1)!;
    const next = ok(
      dropStep(def, layout, first.key, {
        x: last.x + 5,
        y: last.y + last.height + 1,
      }),
    );
    expect(keys(next, phase.key).at(-1)).toBe(first.key);
  });

  it("moves a step into another phase", () => {
    const from = layout.phases[0]!;
    const to = layout.phases[3]!;
    const step = from.steps[0]!;
    const next = ok(
      dropStep(def, layout, step.key, { x: to.x + 5, y: to.y + 3 }),
    );
    expect(keys(next, from.key)).not.toContain(step.key);
    expect(keys(next, to.key)[0]).toBe(step.key);
  });

  it("leaves the definition alone when dropped on no phase", () => {
    const result = dropStep(def, layout, layout.phases[0]!.steps[0]!.key, {
      x: -5000,
      y: -5000,
    });
    expect(result.ok && result.definition === def).toBe(true);
  });
});

describe("dropPhase", () => {
  it("reorders phases by the dropped centre", () => {
    const last = layout.phases.at(-1)!;
    const next = ok(dropPhase(def, layout, "ideation", last.x + last.width));
    expect(next.phases.at(-1)?.key).toBe("ideation");
    const same = ok(dropPhase(def, layout, "ideation", -1000));
    expect(same).toBe(def);
  });
});

describe("moveStepToPhase", () => {
  it("moves an after-step checkpoint to the end of the old phase", () => {
    const next = moveStepToPhase(def, "poc-proposal", "ideation", 0);
    const old = next.phases.find((p) => p.key === "exploration");
    expect(old?.steps?.some((s) => s.key === "poc-proposal")).toBe(false);
    expect(
      old?.checkpoints?.find((c) => c.key === "poc-self-check")?.position,
    ).toBe("phase_end");
    expect(next.phases[0]?.steps?.[0]?.key).toBe("poc-proposal");
  });
});

describe("connectCheckpoint", () => {
  function cp(phaseKey: string, key: string, extra: object = {}) {
    return {
      ...def,
      phases: def.phases.map((p) =>
        p.key === phaseKey
          ? {
              ...p,
              checkpoints: (p.checkpoints ?? []).map((c) =>
                c.key === key ? { ...c, ...extra } : c,
              ),
            }
          : p,
      ),
    } as MethodDefinition;
  }
  const outcomesOf = (d: MethodDefinition, phase: string, key: string) =>
    d.phases
      .find((p) => p.key === phase)
      ?.checkpoints?.find((c) => c.key === key)?.outcomes ?? [];

  it("creates a return outcome to an earlier phase", () => {
    const base = cp("evaluation", "evaluation-decision", { outcomes: [] });
    const result = connectCheckpoint(base, "evaluation-decision", {
      kind: "phase",
      phaseKey: "exploration",
    });
    const added = outcomesOf(ok(result), "evaluation", "evaluation-decision");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      effect: "return",
      target_phase: "exploration",
    });
  });

  it("fills in a return outcome that has no target", () => {
    const base = cp("evaluation", "evaluation-decision", {
      outcomes: [{ key: "back", label: "Back", effect: "return" }],
    });
    const next = ok(
      connectCheckpoint(base, "evaluation-decision", {
        kind: "phase",
        phaseKey: "ideation",
      }),
    );
    const list = outcomesOf(next, "evaluation", "evaluation-decision");
    expect(list).toHaveLength(1);
    expect(list[0]?.target_phase).toBe("ideation");
  });

  it("treats a drop on a step as a drop on its phase", () => {
    const base = cp("evaluation", "evaluation-decision", { outcomes: [] });
    const step = layout.phases[0]!.steps[0]!;
    const result = connectCheckpoint(base, "evaluation-decision", {
      kind: "step",
      phaseKey: "ideation",
      stepKey: step.key,
    });
    expect(result.ok).toBe(true);
  });

  it("refuses a return to the same or a later phase", () => {
    const same = connectCheckpoint(def, "evaluation-decision", {
      kind: "phase",
      phaseKey: "evaluation",
    });
    expect(same).toEqual({
      ok: false,
      reason: "A return must target an earlier phase.",
    });
  });

  it("advances to the next phase only from a phase-end checkpoint", () => {
    const base = cp("ideation", "ideation-decision", { outcomes: [] });
    const next = ok(
      connectCheckpoint(base, "ideation-decision", {
        kind: "phase",
        phaseKey: "exploration",
      }),
    );
    expect(outcomesOf(next, "ideation", "ideation-decision")[0]?.effect).toBe(
      "advance",
    );
    const after = connectCheckpoint(def, "poc-self-check", {
      kind: "phase",
      phaseKey: "demonstration",
    });
    expect(after.ok).toBe(false);
  });

  it("refuses skipping a phase and a second advance", () => {
    const skip = connectCheckpoint(
      cp("ideation", "ideation-decision", { outcomes: [] }),
      "ideation-decision",
      { kind: "phase", phaseKey: "demonstration" },
    );
    expect(skip).toEqual({
      ok: false,
      reason: "A project can only advance to the next phase.",
    });
    const twice = connectCheckpoint(def, "ideation-decision", {
      kind: "phase",
      phaseKey: "exploration",
    });
    expect(twice.ok).toBe(false);
  });

  it("creates stop and complete outcomes by the end state's kind", () => {
    const base = cp("evaluation", "evaluation-decision", { outcomes: [] });
    const stop = ok(
      connectCheckpoint(base, "evaluation-decision", {
        kind: "end",
        key: "stopped",
      }),
    );
    expect(
      outcomesOf(stop, "evaluation", "evaluation-decision")[0],
    ).toMatchObject({
      effect: "stop",
      end_state: "stopped",
    });
    const done = ok(
      connectCheckpoint(base, "evaluation-decision", {
        kind: "end",
        key: "completed",
      }),
    );
    expect(
      outcomesOf(done, "evaluation", "evaluation-decision")[0],
    ).toMatchObject({
      effect: "complete",
      end_state: "completed",
    });
  });

  it("refuses an end state the checkpoint already reaches, and other targets", () => {
    const again = connectCheckpoint(def, "evaluation-decision", {
      kind: "end",
      key: "stopped",
    });
    expect(again.ok).toBe(false);
    expect(connectCheckpoint(def, "evaluation-decision", null).ok).toBe(false);
    expect(
      connectCheckpoint(def, "evaluation-decision", {
        kind: "checkpoint",
        phaseKey: "ideation",
        key: "ideation-decision",
      }).ok,
    ).toBe(false);
    expect(connectCheckpoint(def, "nope", null).ok).toBe(false);
  });
});

describe("paletteItems", () => {
  it("offers the outline's presets plus phase, step and end states", () => {
    expect(paletteItems().map((i) => i.id)).toEqual([
      "phase",
      "step",
      "decision",
      "self-check",
      "self-assessment",
      "notify-wait",
      "end-stopped",
      "end-completed",
    ]);
  });
});
