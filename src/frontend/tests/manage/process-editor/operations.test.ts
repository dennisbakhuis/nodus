import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../src/funnel/methodTypes";
import { slugify, uniqueKey } from "../../../src/manage/process-editor/keys";
import {
  REFS,
  addCheckpoint,
  addEndState,
  addField,
  addIntakeQuestion,
  addIntakeRule,
  addOutcome,
  addPath,
  addPathGroup,
  addPhase,
  addQuestion,
  addQuestionnaire,
  addRole,
  addAuthority,
  addStep,
  addTrack,
  describeRemoval,
  moveCheckpointPlace,
  moveItem,
  moveItemTo,
  removeItem,
  renameItem,
  setRaci,
} from "../../../src/manage/process-editor/operations";
import {
  editorReducer,
  initialState,
  isDirty,
} from "../../../src/manage/process-editor/reducer";
import {
  addCheckpointPreset,
  newMethodTemplate,
} from "../../../src/manage/process-editor/templates";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const bundledDef = bundled as unknown as MethodDefinition;

function base(): MethodDefinition {
  return newMethodTemplate();
}

describe("keys", () => {
  it("slugifies labels", () => {
    expect(slugify("Go to Exploration!")).toBe("go-to-exploration");
    expect(slugify("Café résumé")).toBe("cafe-resume");
    expect(slugify("42 things")).toBe("item-42-things");
    expect(slugify("???", "phase")).toBe("phase");
    expect(slugify("a".repeat(200)).length).toBeLessThanOrEqual(64);
  });

  it("makes keys unique", () => {
    expect(uniqueKey("Idea", ["idea", "idea-2"])).toBe("idea-3");
    expect(uniqueKey("Idea", [])).toBe("idea");
  });

  it("keeps keys unique across phases, steps and checkpoints", () => {
    const { key } = addStep(base(), "explore", "Explore");
    expect(key).toBe("explore-2");
  });
});

describe("operations", () => {
  it("adds, renames, moves and removes phases", () => {
    let { definition: d, key } = addPhase(base(), "Scale up");
    expect(d.phases.map((p) => p.key)).toEqual(["explore", "deliver", key]);
    d = renameItem(d, REFS.phases, key, "Scale it");
    expect(d.phases[2]?.label).toBe("Scale it");
    expect(d.phases[2]?.key).toBe("scale-up");
    d = moveItem(d, REFS.phases, key, -1);
    expect(d.phases.map((p) => p.key)).toEqual([
      "explore",
      "scale-up",
      "deliver",
    ]);
    d = moveItemTo(d, REFS.phases, key, 0);
    expect(d.phases[0]?.key).toBe("scale-up");
    d = removeItem(d, REFS.phases, key);
    expect(d.phases).toHaveLength(2);
  });

  it("does not mutate its input", () => {
    const d = base();
    const copy = JSON.stringify(d);
    addStep(d, "explore", "X");
    removeItem(d, REFS.phases, "explore");
    expect(JSON.stringify(d)).toBe(copy);
  });

  it("handles every kind of element", () => {
    let d = base();
    d = addStep(d, "explore", "Think").definition;
    d = addCheckpoint(d, "explore", "Gate").definition;
    d = addOutcome(d, "explore", "gate", "Go").definition;
    d = addField(d, "Budget").definition;
    d = addQuestionnaire(d, "Safety").definition;
    d = addQuestion(d, "safety", "Is it safe?").definition;
    d = addRole(d, "Sponsor").definition;
    d = addAuthority(d, "Board").definition;
    d = addTrack(d, "Fast").definition;
    d = addPathGroup(d, "Way").definition;
    d = addPath(d, "way", "Build").definition;
    d = addEndState(d, "Parked").definition;
    d = addIntakeQuestion(d, "New to us?").definition;
    d = addIntakeRule(d, "Otherwise").definition;
    expect(d.phases[0]?.steps?.map((s) => s.key)).toContain("think");
    expect(d.phases[0]?.checkpoints?.[0]?.outcomes?.[0]?.key).toBe("go");
    expect(d.questionnaires?.[0]?.questions?.[0]?.text).toBe("Is it safe?");
    expect(d.path_groups?.[0]?.paths[0]?.key).toBe("build-2");
    expect(d.intake?.questions?.[0]?.key).toBe("new-to-us");
    expect(d.intake?.rules?.[0]?.key).toBe("otherwise");
    d = renameItem(d, REFS.questions("safety"), "is-it-safe", "Safe enough?");
    expect(d.questionnaires?.[0]?.questions?.[0]?.text).toBe("Safe enough?");
    expect(d.questionnaires?.[0]?.questions?.[0]?.key).toBe("is-it-safe");
  });

  it("sets and clears RACI", () => {
    let d = setRaci(base(), "explore", "owner", "R");
    expect(d.phases[0]?.raci?.owner).toBe("R");
    d = setRaci(d, "explore", "owner", null);
    expect(d.phases[0]?.raci?.owner).toBeUndefined();
  });

  it("moves a checkpoint between places in a phase", () => {
    let d = addCheckpoint(base(), "explore", "Gate").definition;
    d = moveCheckpointPlace(d, "explore", "gate", -1);
    expect(d.phases[0]?.checkpoints?.[0]?.position).toEqual({
      after_step: "describe",
    });
    d = moveCheckpointPlace(d, "explore", "gate", 1);
    expect(d.phases[0]?.checkpoints?.[0]?.position).toBe("phase_end");
  });
});

describe("reference clean-up", () => {
  it("lists and removes references to a phase", () => {
    const d = base();
    const lines = describeRemoval(d, REFS.phases, "explore");
    expect(lines.join(" ")).toContain("returns to this phase");
    const next = removeItem(d, REFS.phases, "explore");
    const outcome = next.phases[0]?.checkpoints?.[0]?.outcomes?.find(
      (o) => o.key === "return",
    );
    expect(outcome?.target_phase).toBeNull();
  });

  it("cleans an authority from checkpoints and questionnaires", () => {
    let d = addQuestionnaire(base(), "Safety").definition;
    d = {
      ...d,
      questionnaires: [{ ...d.questionnaires![0]!, authority: "owner" }],
    };
    const next = removeItem(d, REFS.authorities, "owner");
    expect(next.phases[1]?.checkpoints?.[0]?.authorities).toEqual([]);
    expect(next.questionnaires?.[0]?.authority).toBeNull();
  });

  it("moves a checkpoint to the phase end when its step is removed", () => {
    let d = addCheckpoint(base(), "explore", "Gate", {
      position: { after_step: "describe" },
    }).definition;
    d = removeItem(d, REFS.steps("explore"), "describe");
    expect(d.phases[0]?.checkpoints?.[0]?.position).toBe("phase_end");
  });

  it("drops a removed path from filters and outcomes", () => {
    let d = addPathGroup(base(), "Way").definition;
    d = addPath(d, "way", "Build").definition;
    d = {
      ...d,
      phases: d.phases.map((p, i) =>
        i === 0 ? { ...p, steps: [{ ...p.steps![0]!, paths: ["build"] }] } : p,
      ),
    };
    d = removeItem(d, REFS.paths("way"), "build");
    expect(d.phases[0]?.steps?.[0]?.paths).toBeUndefined();
  });

  it("removes a role from RACI and authorities", () => {
    const next = removeItem(base(), REFS.roles, "owner");
    expect(next.phases[0]?.raci).toEqual({});
    expect(next.authorities?.[0]?.role_key).toBeNull();
  });

  it("works on the bundled method", () => {
    const first = bundledDef.phases[1]!;
    const lines = describeRemoval(bundledDef, REFS.phases, first.key);
    expect(lines.length).toBeGreaterThan(0);
  });
});

describe("presets", () => {
  it("builds a decision with go, hold, return and stop", () => {
    const { definition, key } = addCheckpointPreset(
      base(),
      "deliver",
      "decision",
    );
    const cp = definition.phases[1]?.checkpoints?.find((c) => c.key === key);
    expect(cp?.outcomes?.map((o) => o.key)).toEqual([
      "go",
      "hold",
      "return",
      "stop",
    ]);
    expect(cp?.outcomes?.[0]?.effect).toBe("complete");
    expect(cp?.rule).toBe("authority_decides");
  });

  it("builds the other presets", () => {
    const d = base();
    const a = addCheckpointPreset(d, "explore", "self-check");
    expect(a.definition.phases[0]?.checkpoints?.[0]?.rule).toBe("team_records");
    const b = addCheckpointPreset(d, "explore", "self-assessment");
    expect(b.definition.phases[0]?.checkpoints?.[0]?.rule).toBe("auto_if_safe");
    const c = addCheckpointPreset(d, "explore", "notify-wait");
    expect(c.definition.phases[0]?.checkpoints?.[0]?.wait_days).toBe(5);
  });
});

describe("reducer", () => {
  it("applies, undoes and redoes", () => {
    let s = initialState(base());
    expect(isDirty(s)).toBe(false);
    s = editorReducer(s, {
      type: "apply",
      fn: (d) => addPhase(d, "Third").definition,
    });
    expect(s.present.phases).toHaveLength(3);
    expect(isDirty(s)).toBe(true);
    s = editorReducer(s, { type: "undo" });
    expect(s.present.phases).toHaveLength(2);
    expect(isDirty(s)).toBe(false);
    s = editorReducer(s, { type: "redo" });
    expect(s.present.phases).toHaveLength(3);
    s = editorReducer(s, { type: "saved", definition: s.present });
    expect(isDirty(s)).toBe(false);
  });

  it("coalesces typing into one undo step", () => {
    let s = initialState(base());
    for (const name of ["A", "AB", "ABC"]) {
      s = editorReducer(s, {
        type: "apply",
        coalesce: "name",
        fn: (d) => ({ ...d, meta: { ...d.meta, name } }),
      });
    }
    expect(s.past).toHaveLength(1);
    s = editorReducer(s, { type: "undo" });
    expect(s.present.meta.name).toBe("New method");
  });

  it("clears redo after a new edit and rekeys history", () => {
    let s = initialState(base());
    s = editorReducer(s, {
      type: "apply",
      fn: (d) => addPhase(d, "X").definition,
    });
    s = editorReducer(s, { type: "undo" });
    s = editorReducer(s, {
      type: "apply",
      fn: (d) => addPhase(d, "Y").definition,
    });
    expect(s.future).toHaveLength(0);
    s = editorReducer(s, { type: "rekey", key: "my-method" });
    expect(s.present.meta.key).toBe("my-method");
    expect(s.past[0]?.meta.key).toBe("my-method");
  });
});
