import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { MethodDefinition } from "../../../src/funnel/methodTypes";
import { TryModal } from "../../../src/manage/process-editor/TryModal";

const def = {
  roles: [],
  tracks: [
    { key: "ts", label: "Technical Service" },
    { key: "di", label: "Division" },
  ],
  authorities: [{ key: "hub", label: "Innovation Hub" }],
  fields: [{ key: "problem", label: "Problem", type: "text" }],
  phases: [
    {
      key: "ideation",
      label: "Ideation",
      description: "Shape the idea.",
      steps: [
        {
          key: "describe",
          label: "Describe",
          description: "Write it down.",
          fields: ["problem"],
          deliverables: [{ key: "brief", label: "Brief" }],
        },
        { key: "talk", label: "Talk to people" },
        { key: "ts-only", label: "Service check", tracks: ["ts"] },
      ],
      checkpoints: [
        {
          key: "gate",
          label: "Idea gate",
          rule: "authority_decides",
          authorities: ["hub"],
          position: "phase_end",
          outcomes: [],
        },
        {
          key: "mid",
          label: "Early look",
          rule: "authority_decides",
          position: { after_step: "describe" },
          required: false,
          outcomes: [],
        },
      ],
    },
    { key: "pilot", label: "Pilot", steps: [], checkpoints: [] },
  ],
} as unknown as MethodDefinition;

describe("TryModal preview", () => {
  it("lists steps and checkpoints in project order with their contents", () => {
    render(
      <MemoryRouter>
        <TryModal open onClose={() => {}} def={def} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));
    const path = screen.getByRole("list", { name: "Project path" });
    const labels = within(path)
      .getAllByRole("listitem", { name: /^(Step|Checkpoint) / })
      .map((li) => li.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Step Describe",
      "Checkpoint Early look",
      "Step Talk to people",
      "Step Service check",
      "Checkpoint Idea gate",
    ]);
    const describe = within(path).getByRole("listitem", {
      name: "Step Describe",
    });
    expect(within(describe).getByText("Write it down.")).toBeInTheDocument();
    expect(within(describe).getByText("Problem")).toBeInTheDocument();
    expect(within(describe).getByText("Brief")).toBeInTheDocument();
    expect(screen.getByText("Decided by Innovation Hub")).toBeInTheDocument();
    expect(screen.getByText(/always-visible words/)).toHaveTextContent("6 ");
  });

  it("drops steps that do not apply to the chosen track", () => {
    render(
      <MemoryRouter>
        <TryModal open onClose={() => {}} def={def} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByText("Service check")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Track"), {
      target: { value: "di" },
    });
    expect(screen.queryByText("Service check")).toBeNull();
  });
});
