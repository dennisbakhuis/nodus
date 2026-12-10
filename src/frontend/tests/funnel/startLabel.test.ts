import { describe, expect, it } from "vitest";
import { startLabel, type IntakeMethod } from "../../src/funnel/proposalTypes";
import { INTAKE_METHODS } from "./ProposalFixtures";

const method = (over: Partial<IntakeMethod> = {}): IntakeMethod => ({
  ...INTAKE_METHODS[0]!,
  ...over,
});

describe("startLabel", () => {
  it("proposes while the methods are unknown or none is published", () => {
    expect(startLabel(null)).toBe("Propose a project");
    expect(startLabel([])).toBe("Propose a project");
  });

  it("hides the entry only when published methods exist but none can be started", () => {
    expect(startLabel([method({ can_start: false })])).toBeNull();
  });

  it("speaks of starting when every startable method is direct", () => {
    expect(
      startLabel([
        method({ mode: "direct" }),
        method({ key: "w", can_start: false }),
      ]),
    ).toBe("Start a project");
    expect(startLabel([method({ mode: "direct" }), method({ key: "v" })])).toBe(
      "Propose a project",
    );
  });
});
