import { describe, expect, it } from "vitest";
import {
  checkpointPlacement,
  checkpointRuleSentence,
  countInWords,
  joinNames,
  methodIntroduction,
  objectionWindowText,
  otherOutcomesSentence,
  outcomeSentence,
  partyPhrase,
  phaseSummary,
  questionnaireSummary,
  restrictionLabels,
  routeChosenAt,
  stepsOnlyFor,
  submittedItems,
  versionSentence,
  whoDecides,
  whoDecidesIntro,
  whoDecidesLabel,
} from "../../src/funnel/methodProse";
import type {
  MethodCheckpoint,
  MethodDefinition,
  MethodPhase,
} from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

function phase(key: string): MethodPhase {
  return definition.phases.find((p) => p.key === key)!;
}

function checkpoint(key: string): MethodCheckpoint {
  return definition.phases
    .flatMap((p) => p.checkpoints ?? [])
    .find((c) => c.key === key)!;
}

describe("wording helpers", () => {
  it("joins names and counts in words", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["A"])).toBe("A");
    expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
    expect(joinNames(["A", "B"], "or")).toBe("A or B");
    expect(countInWords(1, "phase")).toBe("one phase");
    expect(countInWords(5, "phase")).toBe("five phases");
    expect(countInWords(12, "phase")).toBe("12 phases");
  });

  it("turns party labels into sentence form without breaking names", () => {
    expect(partyPhrase("Decision board")).toBe("the decision board");
    expect(partyPhrase("Your team")).toBe("your team");
    expect(partyPhrase("IT board")).toBe("the IT board");
    expect(partyPhrase("The decision-maker")).toBe("the decision-maker");
  });
});

describe("checkpoint wording", () => {
  it("names who decides, as a label and inside a sentence", () => {
    const check = checkpoint("architecture-security-check");
    expect(whoDecidesLabel(definition, check)).toBe(
      "Architecture team and Security team",
    );
    expect(whoDecides(definition, check)).toBe(
      "the architecture team and the security team",
    );
  });

  it("writes one rule sentence per rule", () => {
    expect(
      checkpointRuleSentence(definition, checkpoint("ideation-decision")),
    ).toBe("Your team submits this checkpoint and the business owner decides.");
    expect(
      checkpointRuleSentence(definition, checkpoint("poc-self-check")),
    ).toBe("Your team checks this itself and records the result.");
    expect(
      checkpointRuleSentence(
        definition,
        checkpoint("architecture-security-check"),
      ),
    ).toBe(
      "Your team fills in a self-assessment. When no answer needs review, it passes after an objection window of 5 working days unless someone objects. Otherwise the answers go to the architecture team and the security team, who decide.",
    );
    const window: MethodCheckpoint = {
      key: "x",
      label: "X",
      rule: "objection_window",
      authorities: ["architecture-team", "security-team"],
      wait_days: 3,
    };
    expect(checkpointRuleSentence(definition, window)).toBe(
      "Your team submits it and the architecture team and the security team have an objection window of 3 working days. If nobody objects in that time, it passes.",
    );
    expect(objectionWindowText(definition, window)).toBe("3 working days");
  });

  it("gives the objection window of a self-assessment and none otherwise", () => {
    expect(
      objectionWindowText(
        definition,
        checkpoint("architecture-security-check"),
      ),
    ).toBe("5 working days");
    expect(
      objectionWindowText(definition, checkpoint("ideation-decision")),
    ).toBeNull();
  });

  it("places checkpoints in their phase", () => {
    expect(
      checkpointPlacement(phase("exploration"), checkpoint("poc-self-check")),
    ).toBe("After “Propose a proof of concept”");
    expect(
      checkpointPlacement(
        phase("exploration"),
        checkpoint("exploration-decision"),
      ),
    ).toBe("Ends the phase");
  });

  it("says what each outcome does", () => {
    const decision = checkpoint("exploration-decision");
    const byLabel = (label: string) =>
      decision.outcomes!.find((o) => o.label === label)!;
    const say = (label: string) =>
      outcomeSentence(
        definition,
        phase("exploration"),
        decision,
        byLabel(label),
      );
    expect(say("Go: build")).toMatch(
      /^Moves to Demonstration and sets the route to Build/,
    );
    expect(say("Return to Ideation")).toMatch(
      /^Returns the project to Ideation/,
    );
    expect(say("Stop")).toMatch(/^Stops the project/);
  });

  it("lists what a team hands in, by label", () => {
    expect(submittedItems(definition, checkpoint("ideation-decision"))).toEqual(
      expect.arrayContaining(["Lean business case"]),
    );
    expect(
      submittedItems(definition, checkpoint("ideation-decision")),
    ).not.toContain("division");
  });
});

describe("method wording", () => {
  it("summarises a phase", () => {
    expect(phaseSummary(definition, phase("ideation"))).toBe(
      "4 steps and 1 checkpoint. It ends with the checkpoint “Ideation decision”, decided by the business owner.",
    );
    expect(phaseSummary(definition, phase("demonstration"))).toBe(
      "7 steps and 2 checkpoints. It ends with the checkpoint “Pilot complete”, which your team checks itself.",
    );
  });

  it("writes a three-sentence introduction", () => {
    const text = methodIntroduction(definition);
    expect(text).toMatch(
      /^This process has five phases: Ideation, Exploration, Demonstration, Evaluation and Implementation\./,
    );
    expect(text).toMatch(
      /A project ends as Completed or Stopped, and stopping early is a normal result\.$/,
    );
  });

  it("describes self-assessments, routes and other outcomes", () => {
    const questionnaire = definition.questionnaires![0]!;
    expect(questionnaireSummary(definition, questionnaire)).toBe(
      "6 questions. Answers that need review go to the architecture team and the security team.",
    );
    const build = phase("demonstration").steps!.find(
      (s) => s.key === "build-prototype",
    )!;
    expect(restrictionLabels(definition, build)).toEqual(["Route: Build"]);
    expect(routeChosenAt(definition, "way_forward")).toEqual([
      "Exploration decision",
    ]);
    expect(stepsOnlyFor(definition, "path", "buy")).toEqual([
      "Select a supplier",
    ]);
    expect(otherOutcomesSentence(definition)).toBe(
      "A checkpoint can also put a project on hold for a while or send it back to an earlier phase to improve the work.",
    );
  });

  it("explains the swimlane with the parties of the method", () => {
    const text = whoDecidesIntro(definition);
    expect(text).toContain("the business owner, the decision board");
    expect(text).toContain("your team checks the work itself");
  });

  it("names the version and its publish date", () => {
    expect(
      versionSentence({
        version: 3,
        label: null,
        published_at: "2026-12-03T10:00:00Z",
      }),
    ).toBe("This page describes version 3, published 3 Dec 2026.");
    expect(
      versionSentence({
        version: 4,
        label: "Spring update",
        published_at: null,
      }),
    ).toBe("This page describes version 4 (Spring update).");
  });
});
