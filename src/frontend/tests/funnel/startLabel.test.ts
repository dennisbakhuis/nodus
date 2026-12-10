import { describe, expect, it } from "vitest";
import {
  proposalsViewNeeded,
  startLabel,
  type IntakeMethod,
} from "../../src/funnel/proposalTypes";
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

describe("proposalsViewNeeded", () => {
  it("is needed when a published method validates proposals", () => {
    expect(proposalsViewNeeded([method()], false, {})).toBe(true);
    expect(
      proposalsViewNeeded(
        [method({ mode: "direct" }), method({ key: "v" })],
        false,
        {},
      ),
    ).toBe(true);
  });

  it("is not needed when every method starts directly and nothing is open", () => {
    expect(proposalsViewNeeded([method({ mode: "direct" })], false, {})).toBe(
      false,
    );
    expect(proposalsViewNeeded(null, false, {})).toBe(false);
    expect(proposalsViewNeeded([], false, {})).toBe(false);
  });

  it("stays while the caller has a draft or one waits for validation", () => {
    const direct = [method({ mode: "direct" })];
    expect(proposalsViewNeeded(direct, false, { my_open_proposals: 1 })).toBe(
      true,
    );
    expect(
      proposalsViewNeeded(direct, false, { proposals_to_validate: 2 }),
    ).toBe(true);
  });

  it("stays when the methods cannot be loaded", () => {
    expect(proposalsViewNeeded(null, true, {})).toBe(true);
  });
});
