import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type {
  Comparison,
  Issue,
  MethodDefinition,
} from "../../../../src/funnel/methodTypes";
import CanvasEditor from "../../../../src/manage/process-editor/canvas/CanvasEditor";
import { requestCanvasJump } from "../../../../src/manage/process-editor/canvas/jump";
import {
  EditorProvider,
  type EditorApi,
} from "../../../../src/manage/process-editor/context";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const fixture = bundled as unknown as MethodDefinition;

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  class DOMMatrixStub {
    m22 = 1;
    constructor() {}
  }
  vi.stubGlobal("DOMMatrixReadOnly", DOMMatrixStub);
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: 100,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    value: 100,
  });
});

type Spies = {
  latest: { current: MethodDefinition };
  remove: ReturnType<typeof vi.fn>;
  reveal: ReturnType<typeof vi.fn>;
  jumpTo: ReturnType<typeof vi.fn>;
};

function Harness({
  spies,
  issues = [],
  comparison = null,
}: {
  spies: Spies;
  issues?: Issue[];
  comparison?: Comparison | null;
}) {
  const [def, setDef] = useState<MethodDefinition>(fixture);
  spies.latest.current = def;
  const api: EditorApi = {
    def,
    marks: new Map(),
    issues,
    unbound: new Set(),
    bindings: [],
    isOpen: () => false,
    toggle: () => undefined,
    apply: (fn) => setDef((d) => fn(d)),
    update: () => undefined,
    remove: spies.remove as unknown as EditorApi["remove"],
    openAfterAdd: () => undefined,
    jumpTo: spies.jumpTo as unknown as EditorApi["jumpTo"],
    reveal: spies.reveal as unknown as EditorApi["reveal"],
  };
  return (
    <EditorProvider value={api}>
      <div style={{ height: 800 }}>
        <CanvasEditor
          issues={issues}
          validating={false}
          validationError={null}
          comparison={comparison}
          methodExists
          keyEditable={false}
        />
      </div>
    </EditorProvider>
  );
}

function setup(props: { issues?: Issue[]; comparison?: Comparison } = {}) {
  const spies: Spies = {
    latest: { current: fixture },
    remove: vi.fn(() => Promise.resolve(true)),
    reveal: vi.fn(),
    jumpTo: vi.fn(),
  };
  render(<Harness spies={spies} {...props} />);
  return spies;
}

function node(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${id}"]`,
  );
  if (!el) throw new Error(`No node ${id}`);
  return el;
}

function panel(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-editor-panel]");
  if (!el) throw new Error("No side panel");
  return el;
}

async function ready() {
  await screen.findByRole("group", { name: "Palette" });
  await screen.findByText("Exploration");
}

describe("diagram workspace", () => {
  it("shows the palette, method settings and the accessible hint", async () => {
    setup();
    await ready();
    expect(
      screen.getByRole("group", { name: "Method settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/fully accessible alternative/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show the side panel" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Checks/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("adds a block through the same apply as the outline", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Phase" }));
    expect(spies.latest.current.phases).toHaveLength(fixture.phases.length + 1);
  });

  it("asks for a name after a palette add and lets the key follow it", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Phase" }));
    const input = await screen.findByLabelText("New name for New phase");
    fireEvent.change(input, { target: { value: "Scale up" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const added = spies.latest.current.phases.at(-1);
    expect(added).toMatchObject({ key: "scale-up", label: "Scale up" });
    await waitFor(() => expect(node("phase:scale-up")).toBeTruthy());
  });

  it("opens a method list in the side panel and closes it with Escape", async () => {
    setup();
    await ready();
    const settings = screen.getByRole("group", { name: "Method settings" });
    fireEvent.click(within(settings).getByRole("button", { name: "Fields" }));
    expect(
      within(panel()).getByRole("heading", { level: 2, name: /Fields/ }),
    ).toBeInTheDocument();
    expect(
      within(settings).getByRole("button", { name: "Fields" }),
    ).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(document.activeElement?.id).toBe("editor-panel-heading"),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "Escape",
    });
    expect(
      within(panel()).getByRole("heading", { name: /Nothing selected/ }),
    ).toBeInTheDocument();
  });

  it("goes from a checkpoint to its self-assessment and back", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(node("cp:architecture-security-check"));
    const link = within(panel()).getByRole("button", {
      name: /Edit this self-assessment: Architecture and security/,
    });
    fireEvent.click(link);
    expect(
      within(panel()).getByRole("heading", {
        level: 2,
        name: /Self-assessments/,
      }),
    ).toBeInTheDocument();
    expect(spies.reveal).toHaveBeenCalledWith("questionnaires.0");
    fireEvent.click(
      within(panel()).getByRole("button", {
        name: "Back to Architecture and security self-assessment",
      }),
    );
    expect(
      within(panel()).getByLabelText("Checkpoint label"),
    ).toBeInTheDocument();
  });

  it("links a checkpoint to its decision-maker", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(node("cp:exploration-decision"));
    fireEvent.click(
      within(panel()).getByRole("button", {
        name: "Edit this decision-maker: Decision board",
      }),
    );
    expect(
      within(panel()).getByRole("heading", { level: 2, name: /Authorities/ }),
    ).toBeInTheDocument();
    expect(spies.reveal).toHaveBeenCalledWith("authorities.1");
  });

  it("selects and shows the element of an issue", async () => {
    setup();
    await ready();
    act(() => requestCanvasJump("phases.1.checkpoints.2"));
    expect(
      (within(panel()).getByLabelText("Checkpoint label") as HTMLInputElement)
        .value,
    ).toBe("Exploration decision");
    act(() => requestCanvasJump("questionnaires.0.questions.0"));
    expect(
      within(panel()).getByRole("heading", {
        level: 2,
        name: /Self-assessments/,
      }),
    ).toBeInTheDocument();
  });

  it("lists issues in the strip and badges the node by severity", async () => {
    const spies = setup({
      issues: [
        {
          severity: "error",
          code: "x",
          message: "Needs a decision-maker",
          path: "phases.1.checkpoints.2",
        },
        {
          severity: "warning",
          code: "y",
          message: "No help",
          path: "phases.1.checkpoints.2.help",
        },
      ],
    });
    await ready();
    const badge = within(node("cp:exploration-decision")).getByRole("img", {
      name: "1 error, 1 warning",
    });
    expect(badge.textContent).toBe("2");
    const strip = screen.getByRole("region", { name: "Checks" });
    fireEvent.click(within(strip).getByRole("button", { name: /Checks/ }));
    fireEvent.click(
      within(strip).getByRole("button", { name: /Needs a decision-maker/ }),
    );
    expect(spies.jumpTo).toHaveBeenCalledWith("phases.1.checkpoints.2");
    fireEvent.click(
      within(strip).getByRole("button", { name: /^▾?\s*Checks/ }),
    );
    expect(
      within(strip).queryByRole("button", { name: /Needs a decision-maker/ }),
    ).toBeNull();
  });

  it("renames a node in place with a double-click", async () => {
    const spies = setup();
    await ready();
    fireEvent.doubleClick(
      within(node("step:define-problem")).getByText(
        "Identify and define the problem",
      ),
    );
    const input = screen.getByLabelText(
      "New name for Identify and define the problem",
    );
    fireEvent.change(input, { target: { value: "Frame the problem" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(spies.latest.current.phases[0]?.steps?.[0]?.label).toBe(
      "Frame the problem",
    );
    expect(spies.latest.current.phases[0]?.steps?.[0]?.key).toBe(
      "define-problem",
    );
  });

  it("cancels a rename with Escape", async () => {
    const spies = setup();
    await ready();
    fireEvent.doubleClick(within(node("phase:ideation")).getByText("Ideation"));
    const input = screen.getByLabelText("New name for Ideation");
    fireEvent.change(input, { target: { value: "Other" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(spies.latest.current.phases[0]?.label).toBe("Ideation");
  });

  it("adds a step between two steps with the plus button", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Add after Identify and define the problem",
      }),
    );
    const menu = screen.getByRole("group", {
      name: "Add after Identify and define the problem",
    });
    fireEvent.click(within(menu).getByRole("button", { name: "Step" }));
    const steps = spies.latest.current.phases[0]?.steps ?? [];
    expect(steps).toHaveLength(5);
    expect(steps[1]?.label).toBe("New step");
    expect(await screen.findByLabelText("New name for New step")).toBe(
      document.activeElement,
    );
  });

  it("adds a checkpoint at the end of a phase with the plus button", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "Add at the end of Evaluation" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Checkpoint: self-check" }),
    );
    const cps = spies.latest.current.phases[3]?.checkpoints ?? [];
    expect(cps).toHaveLength(2);
    expect(cps[1]?.rule).toBe("team_records");
    expect(cps[1]?.position).toBe("phase_end");
  });

  it("duplicates the selected step", async () => {
    const spies = setup();
    await ready();
    fireEvent.click(node("step:define-problem"));
    fireEvent.click(
      within(panel()).getByRole("button", { name: "Duplicate step" }),
    );
    const steps = spies.latest.current.phases[0]?.steps ?? [];
    expect(steps[1]?.label).toBe("Identify and define the problem (copy)");
    expect(steps[1]?.key).not.toBe("define-problem");
    expect(
      (within(panel()).getByLabelText("Step label") as HTMLInputElement).value,
    ).toBe("Identify and define the problem (copy)");
  });

  it("removes the selected element with Delete through the confirm flow", async () => {
    const spies = setup();
    await ready();
    const target = node("cp:ideation-decision");
    fireEvent.click(target);
    fireEvent.keyDown(target, { key: "Delete" });
    expect(spies.remove).toHaveBeenCalledWith(
      ["phases", "ideation", "checkpoints"],
      "ideation-decision",
      "Ideation decision",
    );
  });

  it("dims what is not on the chosen route", async () => {
    setup();
    await ready();
    fireEvent.change(screen.getByLabelText("Highlight"), {
      target: { value: "path:way_forward:build" },
    });
    expect(node("step:select-supplier").className).toMatch(/dimmed/);
    expect(node("step:build-prototype").className).not.toMatch(/dimmed/);
    expect(node("step:test-plan").className).not.toMatch(/dimmed/);
  });

  it("marks new and changed elements and can hide the marks", async () => {
    setup({
      comparison: {
        compatible: true,
        changes: [
          {
            kind: "step_added",
            path: "phases.ideation.steps.define-problem",
            breaking: false,
            message: "",
          },
          {
            kind: "text_changed",
            path: "phases.exploration.checkpoints.exploration-decision.help",
            breaking: false,
            message: "",
          },
        ],
      },
    });
    await ready();
    expect(within(node("step:define-problem")).getByText("New"));
    expect(within(node("cp:exploration-decision")).getByText("Changed"));
    fireEvent.click(
      screen.getByLabelText("Mark changes since the published version"),
    );
    expect(within(node("step:define-problem")).queryByText("New")).toBeNull();
  });

  it("starts with the side panel collapsed and expands it", async () => {
    setup();
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "Show the side panel" }),
    );
    expect(screen.getByRole("heading", { name: /Nothing selected/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Hide the side panel" }),
    );
    expect(
      screen.queryByRole("heading", { name: /Nothing selected/ }),
    ).toBeNull();
  });
});
