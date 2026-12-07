import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MethodViewer } from "../../src/funnel/MethodViewer";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

describe("MethodViewer", () => {
  it("renders phases, steps and checkpoints as focusable nodes", () => {
    render(<MethodViewer definition={definition} />);
    expect(
      screen.getByRole("button", { name: "Phase 1: Ideation" }),
    ).toHaveAttribute("tabindex", "0");
    expect(
      screen.getByRole("button", { name: /^Step 1 of Ideation: / }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Checkpoint / }).length).toBe(
      definition.phases.reduce((n, p) => n + (p.checkpoints?.length ?? 0), 0),
    );
    expect(
      screen.getByRole("button", { name: /^End state Completed/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Legend" })).toBeInTheDocument();
  });

  it("selects an element and shows its details", () => {
    const onSelect = vi.fn();
    render(<MethodViewer definition={definition} onSelect={onSelect} />);
    fireEvent.click(
      screen.getByRole("button", { name: /^Checkpoint Ideation/ }),
    );
    expect(onSelect).toHaveBeenCalledWith("phases.0.checkpoints.0");
    const panel = screen.getByRole("complementary", { name: "Details" });
    expect(
      within(panel).getByText(/Rule: Authority decides/),
    ).toBeInTheDocument();
    expect(within(panel).getByText("Outcomes")).toBeInTheDocument();
  });

  it("selects with the keyboard", () => {
    render(<MethodViewer definition={definition} />);
    const phase = screen.getByRole("button", { name: "Phase 2: Exploration" });
    fireEvent.keyDown(phase, { key: "Enter" });
    expect(phase).toHaveAttribute("aria-pressed", "true");
  });

  it("hides the details panel when compact", () => {
    render(<MethodViewer definition={definition} compact />);
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("offers an outline alternative", () => {
    render(<MethodViewer definition={definition} compact />);
    expect(screen.getByText("Outline of the process")).toBeInTheDocument();
  });

  it("names paths and offers a path picker", () => {
    const withPaths: MethodDefinition = {
      ...definition,
      path_groups: [
        {
          key: "way_forward",
          label: "Way forward",
          paths: [
            { key: "build", label: "Build" },
            { key: "buy", label: "Buy" },
          ],
        },
      ],
      phases: definition.phases.map((p, i) =>
        i === 0
          ? {
              ...p,
              steps: (p.steps ?? []).map((s, k) =>
                k === 0 ? { ...s, paths: ["build"] } : s,
              ),
            }
          : p,
      ),
    };
    render(<MethodViewer definition={withPaths} />);
    const picker = screen.getByLabelText("Way forward");
    expect(within(picker).getByText("All routes")).toBeInTheDocument();
    expect(screen.getAllByText(/Route: Build/).length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /^Step 1 of Ideation.*route Build/ }),
    ).toHaveAttribute("opacity", "1");
    fireEvent.change(picker, { target: { value: "buy" } });
    expect(
      screen.getByRole("button", { name: /^Step 1 of Ideation.*route Build/ }),
    ).toHaveAttribute("opacity", "0.3");
  });

  it("draws path-limited steps as labelled parallel branches", () => {
    render(<MethodViewer definition={definition} compact />);
    for (const name of ["Build", "Buy", "Partner"]) {
      expect(
        screen.getByRole("group", { name: `Route ${name}` }),
      ).toBeDefined();
    }
    expect(
      screen.getByRole("group", { name: "Branches by Way forward" }),
    ).toBeInTheDocument();
  });

  it("dims the branches of the other paths", () => {
    render(
      <MethodViewer definition={definition} paths={{ way_forward: "buy" }} />,
    );
    expect(screen.getByRole("group", { name: "Route Buy" })).toHaveAttribute(
      "opacity",
      "1",
    );
    expect(screen.getByRole("group", { name: "Route Build" })).toHaveAttribute(
      "opacity",
      "0.3",
    );
    expect(
      screen.getByRole("button", {
        name: /^Step 2 of Demonstration.*route Build/,
      }),
    ).toHaveAttribute("opacity", "0.3");
    expect(screen.queryByLabelText("Way forward")).toBeNull();
  });

  it("dims branches when a path is picked", () => {
    render(<MethodViewer definition={definition} />);
    fireEvent.change(screen.getByLabelText("Way forward"), {
      target: { value: "partner" },
    });
    expect(
      screen.getByRole("group", { name: "Route Partner" }),
    ).toHaveAttribute("opacity", "1");
    expect(screen.getByRole("group", { name: "Route Buy" })).toHaveAttribute(
      "opacity",
      "0.3",
    );
  });

  it("has a fit to view button", () => {
    render(<MethodViewer definition={definition} />);
    const button = screen.getByRole("button", { name: "Fit to view" });
    fireEvent.click(button);
    expect(button).toBeInTheDocument();
  });

  it("zooms with the wheel only while Ctrl or Cmd is held", () => {
    render(<MethodViewer definition={definition} compact />);
    const canvas = screen
      .getByRole("group", { name: /^Process diagram/ })
      .closest("div") as HTMLElement;
    expect(fireEvent.wheel(canvas, { deltaY: -100 })).toBe(true);
    expect(fireEvent.wheel(canvas, { deltaY: -100, ctrlKey: true })).toBe(
      false,
    );
    expect(fireEvent.wheel(canvas, { deltaY: -100, metaKey: true })).toBe(
      false,
    );
  });

  it("has zoom buttons and a zoom hint", () => {
    render(<MethodViewer definition={definition} />);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Zoom out" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Hold Ctrl or Cmd to zoom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  });

  it("hides stop and return edges until the toggle is on", () => {
    const { container } = render(<MethodViewer definition={definition} />);
    const stops = () =>
      container.querySelectorAll('path[stroke-dasharray="3 4"]');
    const returns = () =>
      container.querySelectorAll('path[stroke-dasharray="6 4"]');
    expect(stops().length).toBe(0);
    expect(returns().length).toBe(0);
    fireEvent.click(screen.getByLabelText("Show exits and returns"));
    expect(stops().length).toBeGreaterThan(0);
    expect(returns().length).toBeGreaterThan(0);
  });

  it("offers no exits toggle when compact", () => {
    render(<MethodViewer definition={definition} compact />);
    expect(screen.queryByLabelText("Show exits and returns")).toBeNull();
  });

  it("gives edge labels a page-coloured backing", () => {
    render(<MethodViewer definition={definition} />);
    const backings = screen.getAllByTestId("edge-label-backing");
    expect(backings.length).toBeGreaterThan(0);
    expect(backings[0]).toHaveAttribute("fill", "var(--color-page-background)");
  });

  it("marks the current phase and earlier ones as done", () => {
    const current = definition.phases[2]?.key as string;
    render(<MethodViewer definition={definition} currentPhaseKey={current} />);
    expect(
      screen.getByRole("button", { name: /^Phase 3: .*\(current\)$/ }),
    ).toHaveAttribute("aria-current", "step");
    expect(
      screen.getByRole("button", { name: /^Phase 1: .*\(done\)$/ }),
    ).toHaveAttribute("data-state", "done");
    expect(
      screen.getByRole("button", { name: /^Phase 4: [^()]*$/ }),
    ).not.toHaveAttribute("data-state");
  });

  it("shows deliverable labels instead of keys in checkpoint details", () => {
    const withForm: MethodDefinition = {
      ...definition,
      phases: definition.phases.map((p, i) =>
        i === 0
          ? {
              ...p,
              steps: (p.steps ?? []).map((st, k) =>
                k === 0
                  ? {
                      ...st,
                      deliverables: [
                        {
                          key: "poc-doc",
                          label: "Proof of concept report",
                          kind: "link",
                        },
                      ],
                    }
                  : st,
              ),
              checkpoints: (p.checkpoints ?? []).map((c, k) =>
                k === 0
                  ? {
                      ...c,
                      form: { ...(c.form ?? {}), deliverables: ["poc-doc"] },
                    }
                  : c,
              ),
            }
          : p,
      ),
    };
    render(<MethodViewer definition={withForm} />);
    fireEvent.click(
      screen.getByRole("button", { name: /^Checkpoint Ideation/ }),
    );
    const panel = screen.getByRole("complementary", { name: "Details" });
    expect(
      within(panel).getByText("Proof of concept report"),
    ).toBeInTheDocument();
    expect(within(panel).queryByText("poc-doc")).toBeNull();
  });
});
