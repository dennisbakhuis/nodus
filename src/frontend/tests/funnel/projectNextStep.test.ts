import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import { nextStep } from "../../src/funnel/projectNextStep";
import { pickDefaultMethod } from "../../src/funnel/funnelFilters";
import { project } from "./FunnelPageFixtures";

const now = new Date("2026-12-07T12:00:00Z");

const definition = {
  authorities: [{ key: "board", label: "Architecture team" }],
  phases: [
    {
      key: "exploration",
      label: "Exploration",
      checkpoints: [
        {
          key: "gate",
          label: "Exploration gate",
          rule: "authority_decides",
          authorities: ["board"],
        },
      ],
    },
  ],
} as unknown as MethodDefinition;

describe("nextStep", () => {
  it("counts the days a decision has waited", () => {
    const step = nextStep(
      project({
        open_attempt: {
          id: "a",
          checkpoint_key: "gate",
          checkpoint_label: "Exploration gate",
          submitted_at: "2026-12-04T12:00:00Z",
          awaiting: ["Architecture team"],
        },
      }),
      null,
      now,
    );
    expect(step.kind).toBe("waiting");
    expect(step.text).toBe("Waiting: Architecture team, 3 days");
  });

  it("names the next checkpoint and who decides it", () => {
    expect(nextStep(project(), definition, now).text).toBe(
      "Next: Exploration gate (Architecture team)",
    );
  });

  it("falls back to the phase when the process is not loaded", () => {
    expect(nextStep(project(), null, now).text).toBe(
      "Next: finish Exploration",
    );
  });

  it("describes held, planned and ended projects", () => {
    expect(nextStep(project({ status: "on_hold" })).text).toBe("On hold");
    expect(nextStep(project({ status: "planned" })).text).toBe(
      "Not started yet",
    );
    expect(
      nextStep(project({ status: "stopped", end_state_label: "No sponsor" }))
        .text,
    ).toBe("No sponsor");
  });
});

describe("pickDefaultMethod", () => {
  it("picks the process with the most projects among the available ones", () => {
    const summary = [
      { method_key: "a", total: 2 },
      { method_key: "b", total: 9 },
      { method_key: "c", total: 20 },
    ];
    expect(pickDefaultMethod(summary, ["a", "b"])).toBe("b");
    expect(pickDefaultMethod([], ["a", "b"])).toBe("a");
    expect(pickDefaultMethod(summary, [])).toBe("");
  });
});
