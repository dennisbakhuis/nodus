import { describe, expect, it } from "vitest";
import type {
  MethodCheckpoint,
  MethodDefinition,
} from "../../../src/funnel/methodTypes";
import {
  activePhaseEnd,
  advanceWithoutCheckpoint,
  applyOutcome,
  appliesTo,
  passingOutcome,
  phaseItems,
  startRun,
} from "../../../src/manage/process-editor/dryRun";

const def: MethodDefinition = {
  schema_version: 1,
  meta: { key: "m", name: "M" },
  tracks: [
    { key: "fast", label: "Fast" },
    { key: "slow", label: "Slow" },
  ],
  path_groups: [
    {
      key: "way",
      label: "Way",
      paths: [
        { key: "build", label: "Build" },
        { key: "buy", label: "Buy" },
      ],
    },
    {
      key: "scope",
      label: "Scope",
      paths: [{ key: "narrow", label: "Narrow" }],
    },
  ],
  phases: [
    {
      key: "a",
      label: "A",
      steps: [
        { key: "s1", label: "S1" },
        { key: "s-fast", label: "Fast only", tracks: ["fast"] },
        { key: "s-buy", label: "Buy only", paths: ["buy"] },
      ],
      checkpoints: [
        {
          key: "after-s1",
          label: "After S1",
          position: { after_step: "s1" },
          rule: "team_records",
          outcomes: [
            { key: "ok", label: "OK", effect: "advance" },
            { key: "again", label: "Again", effect: "stay" },
          ],
        },
        {
          key: "end-a",
          label: "End A",
          position: "phase_end",
          rule: "authority_decides",
          outcomes: [
            { key: "go", label: "Go", effect: "advance", sets_path: "build" },
            {
              key: "go-buy",
              label: "Go buy",
              effect: "advance",
              sets_path: "buy",
            },
            { key: "hold", label: "Hold", effect: "hold" },
            {
              key: "stop",
              label: "Stop",
              effect: "stop",
              end_state: "no",
              sets_path: "buy",
            },
          ],
        },
      ],
    },
    {
      key: "b",
      label: "B",
      steps: [],
      checkpoints: [
        {
          key: "end-b",
          label: "End B",
          rule: "auto_if_safe",
          outcomes: [
            { key: "back", label: "Back", effect: "return", target_phase: "a" },
            {
              key: "done",
              label: "Done",
              effect: "complete",
              end_state: "yes",
            },
          ],
        },
      ],
    },
    { key: "c", label: "C", steps: [], checkpoints: [] },
  ],
  end_states: [
    { key: "no", label: "No", kind: "stopped" },
    { key: "yes", label: "Yes", kind: "completed" },
  ],
};

function cp(phase: number, key: string): MethodCheckpoint {
  return def.phases[phase]!.checkpoints!.find((c) => c.key === key)!;
}

describe("appliesTo", () => {
  it("filters on tracks", () => {
    const step = def.phases[0]!.steps![1]!;
    expect(appliesTo(step, def, { track: "fast", paths: {} })).toBe(true);
    expect(appliesTo(step, def, { track: "slow", paths: {} })).toBe(false);
    expect(appliesTo({}, def, { track: "slow", paths: {} })).toBe(true);
  });

  it("needs a chosen path in every mentioned group", () => {
    const f = { paths: ["buy"] };
    expect(appliesTo(f, def, { track: null, paths: {} })).toBe(false);
    expect(appliesTo(f, def, { track: null, paths: { way: "build" } })).toBe(
      false,
    );
    expect(appliesTo(f, def, { track: null, paths: { way: "buy" } })).toBe(
      true,
    );
  });

  it("combines groups and treats empty lists as never", () => {
    const f = { paths: ["build", "narrow"] };
    expect(appliesTo(f, def, { track: null, paths: { way: "build" } })).toBe(
      false,
    );
    expect(
      appliesTo(f, def, {
        track: null,
        paths: { way: "build", scope: "narrow" },
      }),
    ).toBe(true);
    expect(appliesTo({ paths: [] }, def, { track: null, paths: {} })).toBe(
      false,
    );
    expect(appliesTo({ tracks: [] }, def, { track: "fast", paths: {} })).toBe(
      false,
    );
  });
});

describe("phase items", () => {
  it("orders steps, step checkpoints and phase-end checkpoints", () => {
    const run = startRun(def, "slow");
    const items = phaseItems(def, run);
    expect(
      items.map((i) => (i.kind === "step" ? i.step.key : i.checkpoint.key)),
    ).toEqual(["s1", "after-s1", "s-fast", "s-buy", "end-a"]);
    expect(items.filter((i) => !i.applies).length).toBe(2);
    expect(activePhaseEnd(def, run)?.key).toBe("end-a");
  });
});

describe("applyOutcome", () => {
  it("advances at a phase end and sets a path", () => {
    const run = applyOutcome(
      def,
      startRun(def, "fast"),
      cp(0, "end-a"),
      cp(0, "end-a").outcomes![0]!,
    );
    expect(run.phaseKey).toBe("b");
    expect(run.paths).toEqual({ way: "build" });
    expect(run.status).toBe("running");
  });

  it("replaces the path of the same group", () => {
    let run = applyOutcome(
      def,
      startRun(def, "fast"),
      cp(0, "end-a"),
      cp(0, "end-a").outcomes![0]!,
    );
    run = applyOutcome(def, run, cp(0, "end-a"), cp(0, "end-a").outcomes![1]!);
    expect(run.paths.way).toBe("buy");
  });

  it("stays in the phase after a step checkpoint advance and for stay", () => {
    const start = startRun(def, "fast");
    const advanced = applyOutcome(
      def,
      start,
      cp(0, "after-s1"),
      cp(0, "after-s1").outcomes![0]!,
    );
    expect(advanced.phaseKey).toBe("a");
    const stayed = applyOutcome(
      def,
      start,
      cp(0, "after-s1"),
      cp(0, "after-s1").outcomes![1]!,
    );
    expect(stayed.phaseKey).toBe("a");
    expect(stayed.status).toBe("running");
  });

  it("holds, stops (ignoring sets_path) and completes", () => {
    const start = startRun(def, "fast");
    expect(
      applyOutcome(def, start, cp(0, "end-a"), cp(0, "end-a").outcomes![2]!)
        .status,
    ).toBe("hold");
    const stopped = applyOutcome(
      def,
      start,
      cp(0, "end-a"),
      cp(0, "end-a").outcomes![3]!,
    );
    expect(stopped.status).toBe("stopped");
    expect(stopped.endState).toBe("no");
    expect(stopped.paths).toEqual({});
    const done = applyOutcome(
      def,
      start,
      cp(1, "end-b"),
      cp(1, "end-b").outcomes![1]!,
    );
    expect(done.status).toBe("completed");
    expect(done.endState).toBe("yes");
  });

  it("returns to an earlier phase", () => {
    const inB = { ...startRun(def, "fast"), phaseKey: "b" };
    const run = applyOutcome(
      def,
      inB,
      cp(1, "end-b"),
      cp(1, "end-b").outcomes![0]!,
    );
    expect(run.phaseKey).toBe("a");
  });

  it("finds the outcome that passes by itself", () => {
    expect(passingOutcome(cp(1, "end-b"))?.key).toBe("done");
  });

  it("lets editors advance a phase without a checkpoint", () => {
    const inC = { ...startRun(def, "fast"), phaseKey: "c" };
    expect(activePhaseEnd(def, inC)).toBeUndefined();
    expect(advanceWithoutCheckpoint(def, inC).status).toBe("no-next");
    const inA = { ...startRun(def, "fast"), phaseKey: "b" };
    expect(advanceWithoutCheckpoint(def, inA).phaseKey).toBe("c");
  });
});
