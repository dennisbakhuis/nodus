import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MethodDefinition } from "../../../../src/funnel/methodTypes";
import {
  EditorProvider,
  type EditorApi,
} from "../../../../src/manage/process-editor/context";
import { FlowTab } from "../../../../src/manage/process-editor/FlowTab";
import bundled from "../../../fixtures/five-phase-funnel.nodus-method.json";

const def = bundled as unknown as MethodDefinition;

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

function api(apply: EditorApi["apply"]): EditorApi {
  return {
    def,
    marks: new Map(),
    issues: [],
    unbound: new Set(),
    bindings: [],
    isOpen: () => false,
    toggle: () => undefined,
    apply,
    update: () => undefined,
    remove: () => Promise.resolve(true),
    openAfterAdd: () => undefined,
    jumpTo: () => undefined,
  };
}

describe("Flow tab canvas", () => {
  beforeEach(() => sessionStorage.clear());

  it("switches from the outline to the lazily loaded canvas", async () => {
    const apply = vi.fn();
    render(
      <EditorProvider value={api(apply)}>
        <FlowTab />
      </EditorProvider>,
    );
    expect(screen.getByRole("button", { name: "Outline" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Canvas" }));

    const palette = await screen.findByRole("group", { name: "Palette" });
    expect(palette).toBeInTheDocument();
    expect(
      screen.getByText(/fully accessible alternative/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("Exploration")).toBeInTheDocument();
    expect(sessionStorage.getItem("nodus.processEditor.flowView")).toBe(
      "canvas",
    );
  });

  it("adds a block through the same apply as the outline", async () => {
    const apply = vi.fn();
    sessionStorage.setItem("nodus.processEditor.flowView", "canvas");
    render(
      <EditorProvider value={api(apply)}>
        <FlowTab />
      </EditorProvider>,
    );
    await screen.findByRole("group", { name: "Palette" });
    fireEvent.click(screen.getByRole("button", { name: "+ Phase" }));
    expect(apply).toHaveBeenCalledTimes(1);
    const next = (apply.mock.calls[0]?.[0] as () => MethodDefinition)();
    expect(next.phases).toHaveLength(def.phases.length + 1);
  });
});
