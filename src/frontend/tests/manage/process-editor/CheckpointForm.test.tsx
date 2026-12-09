import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  Issue,
  MethodCheckpoint,
  MethodDefinition,
} from "../../../src/funnel/methodTypes";
import { CheckpointForm } from "../../../src/manage/process-editor/CheckpointForm";
import {
  EditorProvider,
  type EditorApi,
} from "../../../src/manage/process-editor/context";
import { updateItem } from "../../../src/manage/process-editor/operations";
import { resetFolds } from "../../../src/manage/process-editor/ui";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const fixture = bundled as unknown as MethodDefinition;
const latest: { current: MethodDefinition } = { current: fixture };

function checkpoint(def: MethodDefinition): MethodCheckpoint {
  const cp = def.phases[0]?.checkpoints?.[0];
  if (!cp) throw new Error("fixture has no checkpoint");
  return cp;
}

function Harness({ issues = [] }: { issues?: Issue[] }) {
  const [def, setDef] = useState<MethodDefinition>(fixture);
  latest.current = def;
  const api: EditorApi = {
    def,
    marks: new Map(),
    issues,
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
  const phase = def.phases[0];
  if (!phase) throw new Error("fixture has no phase");
  return (
    <EditorProvider value={api}>
      <CheckpointForm phase={phase} cp={checkpoint(def)} />
    </EditorProvider>
  );
}

function part(title: RegExp): HTMLDetailsElement {
  const el = screen.getByText(title).closest("details");
  if (!el) throw new Error(`No part ${title}`);
  return el;
}

beforeEach(() => {
  resetFolds();
  latest.current = fixture;
});

describe("CheckpointForm", () => {
  it("opens the rule and the outcomes and folds the rest to a summary", () => {
    render(<Harness />);
    expect(part(/The rule and who decides/).open).toBe(true);
    expect(part(/The outcomes/).open).toBe(true);
    const filled = part(/What is filled in/);
    expect(filled.open).toBe(false);
    expect(
      within(filled).getByText(/self-assessment.*field.*deliverable.*criteri/),
    ).toBeInTheDocument();
    expect(
      within(part(/Where it sits/)).getByText(
        /At the end of the phase · required/,
      ),
    ).toBeInTheDocument();
  });

  it("marks a folded part that holds an issue", () => {
    render(
      <Harness
        issues={[
          {
            severity: "error",
            code: "x",
            message: "Bad form",
            path: "phases.0.checkpoints.0.form.fields",
          },
        ]}
      />,
    );
    expect(
      within(part(/What is filled in/)).getByRole("img", {
        name: "Has errors",
      }),
    ).toBeInTheDocument();
    expect(
      within(part(/Where it sits/)).queryByRole("img"),
    ).not.toBeInTheDocument();
  });

  it("fills in the waiting days when the rule becomes an objection window", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Rule"), {
      target: { value: "objection_window" },
    });
    expect(checkpoint(latest.current).wait_days).toBe(5);
    expect(screen.getByLabelText("Waiting days (working days)")).toHaveValue(5);
    fireEvent.change(screen.getByLabelText("Rule"), {
      target: { value: "authority_decides" },
    });
    expect("wait_days" in checkpoint(latest.current)).toBe(false);
  });

  it("creates an authority in place and ticks it", () => {
    render(<Harness />);
    const before = fixture.authorities?.length ?? 0;
    fireEvent.click(screen.getByRole("button", { name: "New authority" }));
    fireEvent.change(screen.getByLabelText("Name for new authority"), {
      target: { value: "Safety office" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const authorities = latest.current.authorities ?? [];
    expect(authorities).toHaveLength(before + 1);
    expect(authorities.at(-1)).toMatchObject({
      key: "safety-office",
      label: "Safety office",
    });
    expect(checkpoint(latest.current).authorities).toContain("safety-office");
    expect(screen.getByLabelText("Safety office")).toBeChecked();
  });

  it("creates an end state from an outcome that still needs one", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Add outcome" }));
    fireEvent.change(screen.getByLabelText("Outcome for add outcome"), {
      target: { value: "Drop it" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const effects = screen.getAllByLabelText("Effect");
    fireEvent.change(effects[effects.length - 1] as HTMLElement, {
      target: { value: "stop" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "New stopped end state" }),
    );
    fireEvent.change(screen.getByLabelText("Name for new stopped end state"), {
      target: { value: "Not viable" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(latest.current.end_states?.at(-1)).toMatchObject({
      label: "Not viable",
      kind: "stopped",
    });
    expect(checkpoint(latest.current).outcomes?.at(-1)?.end_state).toBe(
      latest.current.end_states?.at(-1)?.key,
    );
  });
});
