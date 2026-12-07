import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PortfolioOverviewData } from "../../../src/api/funnelOverview";
import PortfolioOverview from "../../../src/funnel/overview/PortfolioOverview";

const getPortfolioOverview = vi.hoisted(() => vi.fn());

vi.mock("../../../src/api/funnelOverview", () => ({
  getPortfolioOverview,
}));

function overview(
  overrides: Partial<PortfolioOverviewData> = {},
): PortfolioOverviewData {
  return {
    method: { key: "innovation", name: "Innovation" },
    totals: { planned: 2, active: 7, on_hold: 1, stopped: 3, completed: 4 },
    phases: [
      {
        key: "explore",
        label: "Explore",
        index: 0,
        active: 4,
        on_hold: 1,
        median_days_in_phase: 20,
        longest: { identifier: "INN-0003", title: "Slow one", days: 90 },
        advanced: 5,
        stopped: 2,
      },
      {
        key: "pilot",
        label: "Pilot",
        index: 1,
        active: 3,
        on_hold: 0,
        median_days_in_phase: null,
        longest: null,
        advanced: 1,
        stopped: 1,
      },
    ],
    divisions: [
      { name: "", count: 1, by_phase: { explore: 1 } },
      { name: "Grid", count: 6, by_phase: { explore: 4, pilot: 2 } },
    ],
    priorities: [
      { id: "p1", name: "Resilience", count: 3, by_phase: { pilot: 3 } },
    ],
    without_priority: 4,
    upcoming_decisions: [
      {
        identifier: "INN-0003",
        title: "Slow one",
        phase_label: "Explore",
        next_decision_date: "2026-01-10",
        overdue: true,
      },
    ],
    open_decisions: 2,
    stale: 5,
    ...overrides,
  };
}

function renderOverview(methodKey: string | null = null) {
  return render(
    <MemoryRouter>
      <PortfolioOverview methodKey={methodKey} />
    </MemoryRouter>,
  );
}

describe("PortfolioOverview", () => {
  beforeEach(() => {
    getPortfolioOverview.mockReset();
  });

  it("asks for the chosen process and shows the totals", async () => {
    getPortfolioOverview.mockResolvedValue(overview());
    renderOverview("innovation");
    const totals = await screen.findByRole("list", { name: "Totals" });
    expect(getPortfolioOverview).toHaveBeenCalledWith("innovation");
    expect(
      within(totals).getByText("Open decisions").previousSibling,
    ).toHaveTextContent("2");
    expect(
      within(totals).getByText("Not checked recently").previousSibling,
    ).toHaveTextContent("5");
    expect(
      within(totals).getByText("Active").previousSibling,
    ).toHaveTextContent("7");
    expect(screen.getByRole("heading", { name: "Overview" })).toBeVisible();
  });

  it("links the longest waiting project and the upcoming decision", async () => {
    getPortfolioOverview.mockResolvedValue(overview());
    renderOverview();
    const links = await screen.findAllByRole("link", { name: /INN-0003/ });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/projects/INN-0003");
    }
    expect(screen.getByText("Overdue")).toBeVisible();
  });

  it("names the empty division and counts projects without a priority", async () => {
    getPortfolioOverview.mockResolvedValue(overview());
    renderOverview();
    expect(await screen.findAllByText("No division")).not.toHaveLength(0);
    expect(
      screen.getByText("4 projects have no strategic priority."),
    ).toBeVisible();
  });

  it("gives every figure a text alternative with the numbers", async () => {
    getPortfolioOverview.mockResolvedValue(overview());
    renderOverview();
    const where = await screen.findByRole("table", {
      name: "Projects per phase",
    });
    expect(within(where).getByText("INN-0003, 90 days")).toBeInTheDocument();
    const divisions = screen.getByRole("table", {
      name: "Projects per division, by phase",
    });
    const rows = within(divisions).getAllByRole("row");
    expect(within(rows[1]!).getByText("Grid")).toBeInTheDocument();
    expect(
      screen.getByRole("table", {
        name: "Projects per strategic priority, by phase",
      }),
    ).toBeInTheDocument();
  });

  it("shows an empty state when there are no projects", async () => {
    getPortfolioOverview.mockResolvedValue(
      overview({
        totals: { planned: 0, active: 0, on_hold: 0, stopped: 0, completed: 0 },
      }),
    );
    renderOverview();
    expect(await screen.findByText("No projects yet")).toBeVisible();
  });

  it("shows a loading state and then an error", async () => {
    getPortfolioOverview.mockRejectedValue(new Error("Boom"));
    renderOverview();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    await waitFor(() => expect(screen.getByText("Boom")).toBeVisible());
  });
});
