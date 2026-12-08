import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import {
  WhoDecides,
  checkpointParties,
  decisionRows,
} from "../../src/funnel/WhoDecides";
import { ProcessMapDialog } from "../../src/funnel/ProcessMapDialog";
import type { MethodDefinition } from "../../src/funnel/methodTypes";
import bundled from "../fixtures/five-phase-funnel.nodus-method.json";

const definition = bundled as unknown as MethodDefinition;

describe("checkpointParties", () => {
  it("names authorities, the reviewers of a self-assessment and the team", () => {
    const [ideation, exploration] = definition.phases;
    const byKey = (key: string) =>
      [ideation, exploration]
        .flatMap((p) => p!.checkpoints ?? [])
        .find((c) => c.key === key)!;
    expect(
      checkpointParties(definition, byKey("ideation-decision")).map(
        (p) => p.label,
      ),
    ).toEqual(["Business owner"]);
    expect(
      checkpointParties(definition, byKey("poc-self-check")).map(
        (p) => p.label,
      ),
    ).toEqual(["Your team"]);
    expect(
      checkpointParties(definition, byKey("architecture-security-check")).map(
        (p) => p.label,
      ),
    ).toEqual(["Architecture team", "Security team"]);
    expect(
      checkpointParties(definition, {
        key: "x",
        label: "X",
        rule: "authority_decides",
      }).map((p) => p.label),
    ).toEqual(["The decision-maker"]);
  });

  it("puts the team first and the authorities in definition order", () => {
    expect(decisionRows(definition).map((r) => r.party.label)).toEqual([
      "Your team",
      "Business owner",
      "Decision board",
      "Portfolio board",
      "Architecture team",
      "Security team",
    ]);
  });
});

describe("WhoDecides", () => {
  it("is a table with a caption, a row per party and a column per phase", () => {
    render(
      <WhoDecides definition={definition} currentPhaseKey="exploration" />,
    );
    const table = screen.getByRole("table", {
      name: "Who decides in each phase",
    });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(6);
    expect(headers[2]).toHaveAttribute("aria-current", "step");
    expect(headers[2]).toHaveTextContent("Exploration (current phase)");
    const board = within(table).getByRole("rowheader", {
      name: "Decision board",
    }).parentElement!;
    const cells = within(board).getAllByRole("cell");
    expect(cells[1]).toHaveTextContent("Exploration decision");
    expect(cells[1]!.querySelector("svg")).toHaveAttribute(
      "data-rule",
      "authority_decides",
    );
    expect(cells[0]).toHaveTextContent("");
    expect(screen.getByRole("list", { name: "Legend" })).toHaveTextContent(
      "Your team checks this itself",
    );
  });
});

describe("ProcessMapDialog", () => {
  it("shows the diagram with the chosen route, who decides and the overview link", () => {
    const withPaths: MethodDefinition = {
      ...definition,
      path_groups: [
        {
          key: "way",
          label: "Route",
          paths: [
            { key: "build", label: "Build" },
            { key: "buy", label: "Buy" },
          ],
        },
      ],
    };
    render(
      <MemoryRouter>
        <ProcessMapDialog
          open
          onClose={vi.fn()}
          definition={withPaths}
          currentPhaseKey="evaluation"
          paths={{ way: "buy" }}
          trackLabel="Technical services"
        />
      </MemoryRouter>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Your project is in Evaluation, the highlighted phase. Earlier phases are done. Track: Technical services.",
    );
    expect(within(dialog).queryByLabelText("Route")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: /^Phase 4: Evaluation/ }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("table", { name: "Who decides in each phase" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("link", { name: "How the process works" }),
    ).toHaveAttribute("href", "/projects/method");
  });

  it("waits for the definition", () => {
    render(
      <MemoryRouter>
        <ProcessMapDialog open onClose={vi.fn()} definition={null} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Loading the process…")).toBeInTheDocument();
  });
});
