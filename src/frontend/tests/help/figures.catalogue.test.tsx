import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HelpFigure } from "../../src/help/HelpFigure";
import { HelpFigureProvider } from "../../src/help/HelpFigureContext";
import type { HelpFigureContextValue } from "../../src/help/HelpFigureContext";
import { figureRegistry } from "../../src/help/figures/registry";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const method = bundled as unknown as MethodDefinition;

const REQUIRED = [
  "checkpoint-rules",
  "checkpoint-rule",
  "attempt-lifecycle",
  "objection-window",
  "project-status",
  "project-journey",
  "phase-strip",
  "routes",
  "who-decides",
  "proposal-flow",
  "outcome-effects",
  "several-authorities",
  "assessment-flow",
  "review-outcomes",
  "method-versions",
  "role-layers",
  "radar-links",
  "decision-session",
  "my-work-anatomy",
  "board-anatomy",
  "project-page-anatomy",
];

const sources = import.meta.glob("../../src/help/figures/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const CHAR_WIDTH = 6.2;

function renderFigure(name: string, value: HelpFigureContextValue, query = "") {
  return render(
    <HelpFigureProvider value={value}>
      <HelpFigure src={`figure:${name}${query}`} alt="Caption" />
    </HelpFigureProvider>,
  );
}

const diagramNames = Object.keys(figureRegistry).filter(
  (name) => !figureRegistry[name]!.needsMethod,
);

describe("figure catalogue", () => {
  it("registers every required figure", () => {
    for (const name of REQUIRED)
      expect(figureRegistry[name], name).toBeDefined();
  });

  it.each(diagramNames)("%s renders without a process", (name) => {
    const { container } = renderFigure(name, {});
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg!.querySelector("title")?.textContent).toBeTruthy();
    expect(svg!.querySelector("desc")?.textContent).toBeTruthy();
  });

  it.each(Object.keys(figureRegistry))(
    "%s renders with the bundled process and has a text alternative",
    (name) => {
      const { container, getByText } = renderFigure(name, {
        method,
        project: { phaseKey: method.phases[1]!.key },
      });
      expect(container.querySelector("figure")).not.toBeNull();
      expect(getByText("Show as text")).toBeInTheDocument();
      const text = figureRegistry[name]!.textAlternative?.({
        params: {},
        context: { method },
      });
      expect(text, name).toBeTruthy();
    },
  );

  it.each(diagramNames)("%s keeps every label inside its box", (name) => {
    const { container } = renderFigure(name, { method });
    for (const node of container.querySelectorAll("text[data-fit]")) {
      const fitWidth = Number(node.getAttribute("data-fit"));
      const length = node.textContent?.length ?? 0;
      expect(
        length * CHAR_WIDTH,
        `${name}: ${node.textContent}`,
      ).toBeLessThanOrEqual(fitWidth + 0.5);
    }
  });

  it("contains no hex colour literal in the figure sources", () => {
    for (const [file, text] of Object.entries(sources)) {
      expect(text, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("draws one checkpoint rule per parameter", () => {
    for (const rule of [
      "auto_if_safe",
      "team_records",
      "authority_decides",
      "objection_window",
    ]) {
      const { container, unmount } = renderFigure(
        "checkpoint-rule",
        {},
        `?rule=${rule}&days=7&who=Architecture%20team`,
      );
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });

  it("scales the objection window with days", () => {
    const five = renderFigure("objection-window", {});
    const countFive = five.container.querySelectorAll("text").length;
    five.unmount();
    const ten = renderFigure("objection-window", {}, "?days=10");
    expect(ten.container.querySelectorAll("text").length).toBeGreaterThan(
      countFive,
    );
  });

  it("marks the current phase in the journey", () => {
    const { container } = renderFigure("project-journey", {
      method,
      project: { phaseKey: method.phases[0]!.key },
    });
    expect(container.textContent).toContain("You are here");
    expect(container.textContent).toContain(method.phases[0]!.label);
  });

  it("falls back to five generic phases without a process", () => {
    const { container } = renderFigure("project-journey", {});
    expect(container.textContent).toContain("Implement");
  });
});
