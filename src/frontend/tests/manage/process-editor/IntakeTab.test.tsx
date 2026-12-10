import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../src/funnel/methodTypes";
import {
  EditorProvider,
  type EditorApi,
} from "../../../src/manage/process-editor/context";
import { IntakeTab } from "../../../src/manage/process-editor/IntakeTab";
import {
  REFS,
  addIntakeQuestion,
  removeItem,
  setIntakeSetting,
  updateItem,
} from "../../../src/manage/process-editor/operations";
import {
  isDirty,
  initialState,
} from "../../../src/manage/process-editor/reducer";
import { describeLocation } from "../../../src/manage/process-editor/issues";
import { resetFolds } from "../../../src/manage/process-editor/ui";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const base = bundled as unknown as MethodDefinition;
const withoutIntake: MethodDefinition = { ...base, intake: undefined };
const latest: { current: MethodDefinition } = { current: withoutIntake };

function Harness({ start }: { start: MethodDefinition }) {
  const [def, setDef] = useState(start);
  latest.current = def;
  const api: EditorApi = {
    def,
    marks: new Map(),
    issues: [],
    unbound: new Set(),
    bindings: [],
    isOpen: () => false,
    toggle: () => undefined,
    apply: (fn) => setDef((d) => fn(d)),
    update: (ref, key, patch) => setDef((d) => updateItem(d, ref, key, patch)),
    remove: () => Promise.resolve(true),
    openAfterAdd: () => undefined,
    jumpTo: () => undefined,
    reveal: () => undefined,
  };
  return (
    <EditorProvider value={api}>
      <IntakeTab />
    </EditorProvider>
  );
}

beforeEach(() => {
  resetFolds();
  latest.current = withoutIntake;
});

describe("IntakeTab settings", () => {
  it("shows the defaults on a method without intake", () => {
    render(<Harness start={withoutIntake} />);
    expect(
      screen.getByRole("radio", { name: /After validation/ }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Any signed-in reader" }),
    ).toBeChecked();
  });

  it("changes both settings and stores only the settings", () => {
    render(<Harness start={withoutIntake} />);
    fireEvent.click(screen.getByRole("radio", { name: /^Directly/ }));
    fireEvent.click(
      screen.getByRole("radio", { name: "Writers and admins only" }),
    );
    expect(latest.current.intake).toEqual({
      mode: "direct",
      who_may_start: "writer",
    });
    expect(screen.getByRole("radio", { name: /^Directly/ })).toBeChecked();
  });
});

describe("intake settings in the definition", () => {
  it("choosing a default on an untouched method changes nothing", () => {
    expect(setIntakeSetting(withoutIntake, "mode", "validated")).toBe(
      withoutIntake,
    );
    expect(setIntakeSetting(withoutIntake, "who_may_start", "reader")).toBe(
      withoutIntake,
    );
    const state = initialState(withoutIntake);
    expect(isDirty(state)).toBe(false);
  });

  it("a settings-only intake survives a JSON round trip and is a change", () => {
    const next = setIntakeSetting(withoutIntake, "mode", "direct");
    expect(isDirty({ ...initialState(withoutIntake), present: next })).toBe(
      true,
    );
    const parsed = JSON.parse(JSON.stringify(next)) as MethodDefinition;
    expect(parsed.intake).toEqual({ mode: "direct" });
    expect(describeLocation(parsed, "intake")).toBe("Intake");
  });

  it("keeps the settings when the last question is removed", () => {
    let def = setIntakeSetting(withoutIntake, "mode", "direct");
    def = setIntakeSetting(def, "who_may_start", "writer");
    const added = addIntakeQuestion(def, "Is it new?");
    expect(added.definition.intake?.mode).toBe("direct");
    const removed = removeItem(
      added.definition,
      REFS.intakeQuestions,
      added.key,
    );
    expect(removed.intake).toMatchObject({
      mode: "direct",
      who_may_start: "writer",
      questions: [],
    });
  });
});
