import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CheckpointGlyph } from "../../src/funnel/CheckpointGlyph";
import { Chip } from "../../src/funnel/Chip";
import { PhaseChip } from "../../src/funnel/PhaseChip";
import { ProjectStatusChip } from "../../src/funnel/ProjectStatusChip";
import type { ProjectStatus } from "../../src/funnel/projectTypes";

describe("Chip", () => {
  it("shows its text with a decorative dot by default", () => {
    const { container } = render(<Chip tone="success">Done</Chip>);
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("shows a given icon and title", () => {
    render(
      <Chip tone="danger" icon="!" title="Careful">
        Stopped
      </Chip>,
    );
    expect(screen.getByText("!")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTitle("Careful")).toBeInTheDocument();
  });
});

describe("ProjectStatusChip", () => {
  const cases: [ProjectStatus, string][] = [
    ["planned", "Planned"],
    ["active", "Active"],
    ["on_hold", "On hold"],
    ["stopped", "Stopped"],
    ["completed", "Completed"],
  ];
  it.each(cases)("renders %s with its label", (status, label) => {
    const { container } = render(<ProjectStatusChip status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(container.querySelector(`[data-status="${status}"]`)).not.toBeNull();
  });
});

describe("PhaseChip", () => {
  it("shows the number and name and tints by position", () => {
    const { container, rerender } = render(
      <PhaseChip index={0} label="Ideation" />,
    );
    expect(screen.getByText("1 · Ideation")).toBeInTheDocument();
    expect(container.querySelector('[data-phase="1"]')).not.toBeNull();
    rerender(<PhaseChip index={4} label="Scale" total={5} />);
    expect(container.querySelector('[data-phase="5"]')).not.toBeNull();
    expect(screen.getByTitle("Phase 5 of 5")).toBeInTheDocument();
  });

  it("keeps the last tint for later phases", () => {
    const { container } = render(<PhaseChip index={7} label="Late" />);
    expect(container.querySelector('[data-phase="5"]')).not.toBeNull();
  });
});

describe("CheckpointGlyph", () => {
  it("is hidden from assistive technology by default", () => {
    const { container } = render(<CheckpointGlyph rule="team_records" />);
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("gets an accessible name from the title", () => {
    render(<CheckpointGlyph rule="authority_decides" title="Decided" />);
    expect(screen.getByRole("img", { name: "Decided" })).toBeInTheDocument();
  });

  it("draws an inner diamond for the objection window", () => {
    const { container } = render(
      <CheckpointGlyph rule="objection_window" size={20} />,
    );
    expect(container.querySelectorAll("polygon").length).toBe(2);
    expect(container.querySelector("svg")).toHaveAttribute("width", "20");
  });
});
