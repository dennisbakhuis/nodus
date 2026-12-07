import { describe, expect, it } from "vitest";
import {
  nextStep,
  readyText,
  stepsText,
  waitingText,
  windowText,
} from "../../src/funnel/projectNextStep";
import { nextStepFor } from "../../src/funnel/NextStepCard";
import { pickDefaultMethod } from "../../src/funnel/funnelFilters";
import type {
  CheckpointBrief,
  ProjectListItem,
} from "../../src/funnel/projectTypes";
import { project } from "./FunnelPageFixtures";
import { makeDetail, readerPermissions } from "./ProjectFixtures";

const gate: CheckpointBrief = {
  key: "gate",
  label: "Exploration gate",
  rule: "authority_decides",
  deciders: ["Architecture team"],
  has_assessment: false,
};

function withFacts(
  overrides: Partial<ProjectListItem["next_step"]>,
  rest: Partial<ProjectListItem> = {},
) {
  return project({
    next_step: { ...project().next_step, ...overrides },
    ...rest,
  });
}

describe("nextStep", () => {
  it("names who a decision waits for, from the row alone", () => {
    const step = nextStep(
      project({
        open_attempt: {
          id: "a",
          checkpoint_key: "gate",
          checkpoint_label: "Exploration gate",
          submitted_at: "2026-12-04T12:00:00Z",
          awaiting: ["Architecture team"],
          rule: "authority_decides",
          working_days_left: null,
        },
      }),
    );
    expect(step.kind).toBe("waiting");
    expect(step.text).toBe(
      "Waiting for Architecture team to decide on Exploration gate.",
    );
    expect(step.clock).toBeNull();
  });

  it("uses the working days the server counted for an objection window", () => {
    const step = nextStep(
      project({
        open_attempt: {
          id: "a",
          checkpoint_key: "gate",
          checkpoint_label: "Exploration gate",
          submitted_at: "2026-12-01T12:00:00Z",
          due_at: "2026-12-12",
          awaiting: ["Security team", "Legal team"],
          rule: "objection_window",
          working_days_left: 3,
        },
      }),
    );
    expect(step.text).toBe(
      "Exploration gate passes on 12 Dec 2026 unless Security team and Legal team object.",
    );
    expect(step.clock).toBe("3 working days left in the objection window.");
  });

  it("says the window is paused", () => {
    const step = nextStep(
      project({
        open_attempt: {
          id: "a",
          checkpoint_key: "gate",
          checkpoint_label: "Gate",
          submitted_at: "2026-12-01T12:00:00Z",
          paused: true,
          rule: "objection_window",
          working_days_left: 2,
        },
      }),
    );
    expect(step.clock).toBe(
      "The objection window is paused until the questions are answered.",
    );
  });

  it("counts the steps before the next checkpoint with proper plurals", () => {
    expect(nextStep(withFacts({ steps_open_before_checkpoint: 1 })).text).toBe(
      "The project team has 1 step still to do before Exploration gate.",
    );
    expect(nextStep(withFacts({ steps_open_before_checkpoint: 3 })).text).toBe(
      "The project team has 3 steps still to do before Exploration gate.",
    );
  });

  it("names the checkpoint and who decides it when the steps are done", () => {
    const step = nextStep(project());
    expect(step.text).toBe(
      "The project team submits Exploration gate to Architecture team next.",
    );
    expect(step.checkpointLabel).toBe("Exploration gate");
    expect(step.rule).toBe("authority_decides");
  });

  it("describes held, planned and ended projects", () => {
    expect(nextStep(project({ status: "on_hold" })).text).toBe(
      "This project is on hold.",
    );
    expect(nextStep(project({ status: "planned" })).text).toBe(
      "Not started yet",
    );
    expect(
      nextStep(project({ status: "stopped", end_state_label: "No sponsor" }))
        .text,
    ).toBe("This project was stopped: No sponsor");
  });
});

describe("one wording for every screen", () => {
  it("reads the same on the page for a reader who cannot act", () => {
    const detail = makeDetail({
      permissions: readerPermissions,
    });
    expect(nextStepFor(detail).text).toBe(nextStep(detail).text);
    const ready = makeDetail({
      permissions: readerPermissions,
      current_phase: {
        ...detail.current_phase,
        steps: detail.current_phase.steps.map((s) => ({ ...s, done: true })),
      },
      next_step: { ...detail.next_step, steps_open_before_checkpoint: 0 },
    });
    expect(nextStepFor(ready).text).toBe(nextStep(ready).text);
  });

  it("builds every sentence from the shared builders", () => {
    expect(stepsText(2, gate, null, "team")).toBe(
      "Your team: finish 2 steps, then submit Exploration gate to Architecture team.",
    );
    expect(stepsText(1, null, "Pilot", "team")).toBe(
      "Your team: finish 1 step, then move the project to Pilot.",
    );
    expect(readyText(gate, "team")).toBe(
      "Ready to submit Exploration gate to Architecture team.",
    );
    expect(waitingText("Gate", "decide", [])).toBe(
      "Waiting for the decision-maker to decide on Gate.",
    );
    expect(windowText(0)).toBe(
      "Today is the last day of the objection window.",
    );
    expect(windowText(1)).toBe("1 working day left in the objection window.");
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
