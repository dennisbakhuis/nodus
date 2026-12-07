import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HelpFigure } from "../../src/help/HelpFigure";
import { HelpFigureProvider } from "../../src/help/HelpFigureContext";
import {
  figureNames,
  figureRegistry,
  getFigure,
  parseFigureSrc,
} from "../../src/help/figures/registry";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const method = bundled as unknown as MethodDefinition;

const helpDocs = import.meta.glob("../../src/help/content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const guideDocs = import.meta.glob("../../src/guide/content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function figureReferences(): { file: string; name: string }[] {
  const found: { file: string; name: string }[] = [];
  for (const [file, text] of Object.entries({ ...helpDocs, ...guideDocs })) {
    for (const match of text.matchAll(/!\[[^\]]*\]\((figure:[^)\s]+)\)/g)) {
      found.push({ file, name: parseFigureSrc(match[1]!).name });
    }
  }
  return found;
}

describe("figure registry", () => {
  it("resolves every figure reference in the bundled markdown", () => {
    const references = figureReferences();
    expect(references.length).toBeGreaterThan(0);
    for (const { file, name } of references) {
      expect(getFigure(name), `${file}: ${name}`).toBeDefined();
    }
  });

  it("keeps the radar figure names", () => {
    expect(figureNames()).toEqual(
      expect.arrayContaining([
        "scouting-cycle",
        "radar-anatomy",
        "lifecycle",
        "roles",
        "tree-layouts",
        "tree-nodes",
      ]),
    );
  });

  it("registers the portfolio overview figure", () => {
    expect(figureNames()).toContain("portfolio-overview");
  });

  it("gives every figure a title and a description", () => {
    for (const [name, definition] of Object.entries(figureRegistry)) {
      expect(definition.title, name).toBeTruthy();
      expect(definition.description, name).toBeTruthy();
    }
  });

  it("parses parameters", () => {
    expect(parseFigureSrc("figure:x?a=1&b=two")).toEqual({
      name: "x",
      params: { a: "1", b: "two" },
    });
    expect(parseFigureSrc("figure:x")).toEqual({ name: "x", params: {} });
  });
});

describe("HelpFigure", () => {
  it.each(Object.keys(figureRegistry))(
    "renders %s with a caption, title and description",
    (name) => {
      const { container } = render(
        <HelpFigureProvider value={{ method }}>
          <HelpFigure src={`figure:${name}`} alt="My caption" />
        </HelpFigureProvider>,
      );
      expect(container.querySelector("figure")).not.toBeNull();
      expect(screen.getByText("My caption").tagName).toBe("FIGCAPTION");
      if (name === "who-decides") return;
      const svg = container.querySelector("svg")!;
      expect(svg.querySelector("title")?.textContent).toBeTruthy();
      expect(svg.querySelector("desc")?.textContent).toBeTruthy();
    },
  );

  it("offers a text alternative", () => {
    render(<HelpFigure src="figure:lifecycle" alt="Caption" />);
    expect(screen.getByText("Show as text")).toBeInTheDocument();
  });

  it("uses only design tokens for colour", () => {
    const { container } = render(
      <HelpFigure src="figure:radar-anatomy" alt="Caption" />,
    );
    const html = container.innerHTML;
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });

  it("draws the published method when one is supplied", () => {
    render(
      <HelpFigureProvider
        value={{ method, project: { phaseKey: method.phases[0]!.key } }}
      >
        <HelpFigure src="figure:process-phases" alt="Phases" />
      </HelpFigureProvider>,
    );
    expect(screen.getByText(method.phases[0]!.label)).toBeInTheDocument();
  });

  it("shows a neutral fallback when the method is missing", () => {
    const { container } = render(
      <HelpFigure src="figure:process-phases" alt="Phases" />,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent(/published process/i);
    expect(screen.getByText("Phases").tagName).toBe("FIGCAPTION");
  });

  it("does not break on an unknown figure name", () => {
    const { container } = render(
      <HelpFigure src="figure:does-not-exist" alt="Nope" />,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("figure")).toBeNull();
  });
});
