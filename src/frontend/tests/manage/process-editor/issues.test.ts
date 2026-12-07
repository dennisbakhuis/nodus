import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../src/funnel/methodTypes";
import {
  describeChange,
  describeLocation,
} from "../../../src/manage/process-editor/issues";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;

describe("describeLocation", () => {
  it("describes a checkpoint by position", () => {
    const phase = def.phases[1]!;
    const cp = phase.checkpoints![0]!;
    expect(describeLocation(def, "phases.1.checkpoints.0")).toBe(
      `Phase 2 ${phase.label} › checkpoint ${cp.label}`,
    );
  });

  it("describes the same element by key", () => {
    const phase = def.phases[1]!;
    const cp = phase.checkpoints![0]!;
    expect(
      describeLocation(def, `phases.${phase.key}.checkpoints.${cp.key}.help`),
    ).toBe(`Phase 2 ${phase.label} › checkpoint ${cp.label} › help text`);
  });

  it("names the method-level texts and removed elements", () => {
    expect(describeLocation(def, "meta.overview")).toBe(
      "Method settings › overview",
    );
    expect(describeLocation(def, "phases.gone")).toBe("Phase gone");
    expect(describeLocation(def, "")).toBe("The method");
  });
});

describe("describeChange", () => {
  it("rewrites help and note changes", () => {
    const change = {
      kind: "text_changed",
      path: "phases.x.help",
      message: "m",
    };
    expect(describeChange(change)).toBe("Help text changed.");
    expect(describeChange({ ...change, path: "meta.editor_note" })).toBe(
      "Note for editors changed.",
    );
    expect(describeChange({ ...change, kind: "other" })).toBe("m");
  });
});
