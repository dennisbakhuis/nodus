import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { Issue, MethodDefinition } from "../../../src/funnel/methodTypes";
import { CheckpointForm } from "../../../src/manage/process-editor/CheckpointForm";
import {
  EditorProvider,
  type EditorApi,
} from "../../../src/manage/process-editor/context";
import {
  PhaseForm,
  StepForm,
} from "../../../src/manage/process-editor/FlowForms";
import {
  FieldsTab,
  RolesTab,
} from "../../../src/manage/process-editor/ListTabs";
import { markIndex } from "../../../src/manage/process-editor/issues";
import { updateItem } from "../../../src/manage/process-editor/operations";
import { OverviewTab } from "../../../src/manage/process-editor/OverviewTab";
import {
  alwaysVisibleWords,
  splitFirstSentence,
} from "../../../src/manage/process-editor/textLimits";
import { resetFolds } from "../../../src/manage/process-editor/ui";
import bundled from "../../fixtures/five-phase-funnel.nodus-method.json";

const base = bundled as unknown as MethodDefinition;
const latest: { current: MethodDefinition } = { current: base };

function withTracks(): MethodDefinition {
  const def = structuredClone(base);
  def.tracks = [
    { key: "fast", label: "Fast" },
    { key: "slow", label: "Slow" },
  ];
  const step = def.phases[0]!.steps![0]!;
  step.deliverables = [{ key: "doc", label: "Doc" }];
  return def;
}

function Harness({
  initial = base,
  issues = [],
  children,
}: {
  initial?: MethodDefinition;
  issues?: Issue[];
  children: (def: MethodDefinition) => ReactNode;
}) {
  const [def, setDef] = useState<MethodDefinition>(initial);
  latest.current = def;
  const api: EditorApi = {
    def,
    marks: markIndex(issues),
    issues,
    unbound: new Set(),
    bindings: [],
    isOpen: () => true,
    toggle: () => undefined,
    apply: (fn) => setDef((d) => fn(d)),
    update: (ref, key, patch) => setDef((d) => updateItem(d, ref, key, patch)),
    remove: () => Promise.resolve(true),
    openAfterAdd: () => undefined,
    jumpTo: () => undefined,
    reveal: () => undefined,
  };
  return <EditorProvider value={api}>{children(def)}</EditorProvider>;
}

beforeEach(() => {
  resetFolds();
  latest.current = base;
});

const LONG =
  "This first sentence stays visible for everyone. This second sentence explains the details at length so that the whole text is clearly over the target of one hundred and forty characters.";

describe("splitFirstSentence", () => {
  it("splits after the first sentence", () => {
    expect(splitFirstSentence(LONG)).toEqual({
      first: "This first sentence stays visible for everyone.",
      rest: "This second sentence explains the details at length so that the whole text is clearly over the target of one hundred and forty characters.",
    });
  });

  it("does not split on abbreviations, initials or decimals", () => {
    expect(splitFirstSentence("Use tools e.g. Excel. Then stop")).toEqual({
      first: "Use tools e.g. Excel.",
      rest: "Then stop",
    });
    expect(splitFirstSentence("Costs 3.5 euro i.e. Cheap. Done")).toEqual({
      first: "Costs 3.5 euro i.e. Cheap.",
      rest: "Done",
    });
    expect(splitFirstSentence("Ask J. Smith about it")).toBeNull();
    expect(splitFirstSentence("About 2. Next")).toBeNull();
  });

  it("returns null without a safe split", () => {
    expect(splitFirstSentence("One long sentence without any stop")).toBeNull();
    expect(splitFirstSentence("Only one sentence.")).toBeNull();
    expect(splitFirstSentence("See (the note. Then more) here")).toBeNull();
  });
});

describe("short line", () => {
  it("shows a live counter that turns to a warning style when over", () => {
    render(<Harness>{(def) => <PhaseForm phase={def.phases[0]!} />}</Harness>);
    const input = screen.getByLabelText("Short line (always shown)");
    fireEvent.change(input, { target: { value: "x".repeat(240) } });
    const counter = screen.getByText(/240 \/ 240 characters/);
    expect(counter).toHaveAttribute("data-over", "false");
    fireEvent.change(input, { target: { value: "x".repeat(241) } });
    expect(screen.getByText(/241 \/ 240 characters/)).toHaveAttribute(
      "data-over",
      "true",
    );
  });

  it("relabels description and help on steps", () => {
    render(
      <Harness>
        {(def) => (
          <StepForm phase={def.phases[0]!} step={def.phases[0]!.steps![0]!} />
        )}
      </Harness>,
    );
    expect(screen.getByLabelText("Short line (always shown)")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Explanation \(shown on demand\)/ }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Description")).toBeNull();
  });

  it("moves everything after the first sentence to the explanation", () => {
    render(
      <Harness>
        {(def) => (
          <StepForm phase={def.phases[0]!} step={def.phases[0]!.steps![0]!} />
        )}
      </Harness>,
    );
    expect(screen.queryByText("Move to explanation")).toBeNull();
    fireEvent.change(screen.getByLabelText("Short line (always shown)"), {
      target: { value: LONG },
    });
    fireEvent.click(screen.getByText("Move to explanation"));
    const step = latest.current.phases[0]!.steps![0]!;
    expect(step.description).toBe(
      "This first sentence stays visible for everyone.",
    );
    expect(step.help).toContain("This second sentence explains");
  });

  it("appends to an existing explanation", () => {
    const def = structuredClone(base);
    def.phases[0]!.steps![0]!.help = "Existing.";
    render(
      <Harness initial={def}>
        {(d) => (
          <StepForm phase={d.phases[0]!} step={d.phases[0]!.steps![0]!} />
        )}
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText("Short line (always shown)"), {
      target: { value: LONG },
    });
    fireEvent.click(screen.getByText("Move to explanation"));
    expect(latest.current.phases[0]!.steps![0]!.help).toMatch(
      /^Existing\.\n\nThis second sentence/,
    );
  });

  it("says so and changes nothing when there is no safe split", () => {
    render(
      <Harness>
        {(def) => (
          <StepForm phase={def.phases[0]!} step={def.phases[0]!.steps![0]!} />
        )}
      </Harness>,
    );
    const text = "word ".repeat(40).trim();
    fireEvent.change(screen.getByLabelText("Short line (always shown)"), {
      target: { value: text },
    });
    fireEvent.click(screen.getByText("Move to explanation"));
    expect(screen.getByText(/No safe place to split/)).toBeTruthy();
    const step = latest.current.phases[0]!.steps![0]!;
    expect(step.description).toBe(text);
    expect(step.help).toBe(base.phases[0]!.steps![0]!.help);
  });

  it("moves on checkpoints too", () => {
    render(
      <Harness>
        {(def) => (
          <CheckpointForm
            phase={def.phases[0]!}
            cp={def.phases[0]!.checkpoints![0]!}
          />
        )}
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText("Short line (always shown)"), {
      target: { value: LONG },
    });
    fireEvent.click(screen.getByText("Move to explanation"));
    const cp = latest.current.phases[0]!.checkpoints![0]!;
    expect(cp.description).toBe(
      "This first sentence stays visible for everyone.",
    );
    expect(cp.help).toContain("This second sentence explains");
  });

  it("keeps the label and counts on role descriptions and field help", () => {
    render(
      <Harness>
        {() => (
          <>
            <RolesTab />
            <FieldsTab />
          </>
        )}
      </Harness>,
    );
    const role = screen.getAllByLabelText("Description")[0]!;
    fireEvent.change(role, { target: { value: "y".repeat(141) } });
    expect(screen.getByText(/141 \/ 140 characters/)).toHaveAttribute(
      "data-over",
      "true",
    );
    const help = screen.getAllByLabelText("Help text")[0]!;
    fireEvent.change(help, { target: { value: "z".repeat(91) } });
    expect(screen.getByText(/91 \/ 90 characters/)).toHaveAttribute(
      "data-over",
      "true",
    );
    expect(screen.queryByText("Move to explanation")).toBeNull();
  });

  it("marks the input a text_long warning points at", () => {
    const issue: Issue = {
      severity: "warning",
      code: "text_long",
      message: "Too long",
      path: "phases.0.description",
    };
    render(
      <Harness issues={[issue]}>
        {() => <PhaseForm phase={base.phases[0]!} />}
      </Harness>,
    );
    expect(screen.getByRole("img", { name: "Has warnings" })).toBeTruthy();
  });
});

describe("new fields", () => {
  it("edits the example of a field and removes it when blank", () => {
    render(<Harness>{() => <FieldsTab />}</Harness>);
    const input = screen.getAllByLabelText(
      "Example (shown as placeholder)",
    )[0]!;
    fireEvent.change(input, { target: { value: "Division A" } });
    expect(latest.current.fields![0]!.example).toBe("Division A");
    fireEvent.change(input, { target: { value: "" } });
    expect("example" in latest.current.fields![0]!).toBe(false);
  });

  it("edits who fills a role per track", () => {
    render(<Harness initial={withTracks()}>{() => <RolesTab />}</Harness>);
    fireEvent.change(screen.getAllByLabelText("Filled by on Fast")[0]!, {
      target: { value: "Team lead" },
    });
    fireEvent.change(screen.getAllByLabelText("Filled by on Slow")[0]!, {
      target: { value: "Sponsor" },
    });
    expect(latest.current.roles![0]!.filled_by).toEqual({
      fast: "Team lead",
      slow: "Sponsor",
    });
    fireEvent.change(screen.getAllByLabelText("Filled by on Fast")[0]!, {
      target: { value: "" },
    });
    expect(latest.current.roles![0]!.filled_by).toEqual({ slow: "Sponsor" });
    fireEvent.change(screen.getAllByLabelText("Filled by on Slow")[0]!, {
      target: { value: "" },
    });
    expect("filled_by" in latest.current.roles![0]!).toBe(false);
  });

  it("hides the filled-by grid when the method has no tracks", () => {
    render(<Harness>{() => <RolesTab />}</Harness>);
    expect(screen.queryByLabelText(/Filled by on/)).toBeNull();
  });

  it("edits the template link of a deliverable", () => {
    const def = withTracks();
    render(
      <Harness initial={def}>
        {(d) => (
          <StepForm phase={d.phases[0]!} step={d.phases[0]!.steps![0]!} />
        )}
      </Harness>,
    );
    fireEvent.change(screen.getByLabelText("Template link (optional)"), {
      target: { value: "https://example.org/t" },
    });
    expect(
      latest.current.phases[0]!.steps![0]!.deliverables![0]!.template_url,
    ).toBe("https://example.org/t");
    fireEvent.change(screen.getByLabelText("Template link (optional)"), {
      target: { value: " " },
    });
    expect(
      "template_url" in latest.current.phases[0]!.steps![0]!.deliverables![0]!,
    ).toBe(false);
  });

  it("marks an unknown track in filled_by", () => {
    const def = withTracks();
    def.roles![0]!.filled_by = { gone: "X" };
    const issue: Issue = {
      severity: "error",
      code: "unknown_reference",
      message: "No track",
      path: "roles.0.filled_by.gone",
    };
    render(
      <Harness initial={def} issues={[issue]}>
        {() => <RolesTab />}
      </Harness>,
    );
    expect(
      screen.getAllByRole("img", { name: "Has errors" }).length,
    ).toBeGreaterThan(0);
  });
});

describe("always-visible words", () => {
  it("counts per phase and once for roles and field help", () => {
    const def = structuredClone(base);
    for (const p of def.phases) {
      p.description = "";
      for (const s of p.steps ?? []) s.description = "";
      for (const c of p.checkpoints ?? []) c.description = "";
    }
    for (const r of def.roles ?? []) r.description = "";
    for (const f of def.fields ?? []) f.help = "";
    def.phases[0]!.description = "one two three";
    def.phases[0]!.steps![0]!.description = "four five";
    def.phases[0]!.checkpoints![0]!.description = "six";
    def.roles![0]!.description = "seven eight";
    def.fields![0]!.help = "nine";
    const words = alwaysVisibleWords(def);
    expect(words.phases[0]!.words).toBe(6);
    expect(words.phases[1]!.words).toBe(0);
    expect(words.method).toBe(3);
  });

  it("is shown on the overview tab", () => {
    render(<Harness>{() => <OverviewTab />}</Harness>);
    expect(screen.getByText(/Ideation: \d+ words?/)).toBeTruthy();
    expect(screen.getByText(/count once for the whole method/)).toBeTruthy();
  });
});
