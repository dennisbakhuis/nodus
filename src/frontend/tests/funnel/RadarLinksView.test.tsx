import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RadarMismatch } from "../../src/funnel/radarTypes";
import { mismatch } from "./RadarFixtures";

const api = vi.hoisted(() => ({ listRadarMismatches: vi.fn() }));
vi.mock("../../src/api/funnelRadar", () => api);
vi.mock("../../src/topic-detail/TopicDetailModal", () => ({
  TopicDetailModal: ({ slug, open }: { slug: string | null; open: boolean }) =>
    open ? <div>Detail of {slug}</div> : null,
}));

import { RadarLinksView } from "../../src/funnel/RadarLinksView";

function renderView() {
  render(
    <MemoryRouter>
      <RadarLinksView />
    </MemoryRouter>,
  );
}

describe("RadarLinksView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists mismatches with ring, reason and linked projects", async () => {
    api.listRadarMismatches.mockResolvedValue({ items: [mismatch], total: 1 });
    renderView();
    expect(await screen.findByText(mismatch.reason)).toBeInTheDocument();
    expect(
      screen.getByText(/nothing is changed automatically/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "INN-0003" })).toHaveAttribute(
      "href",
      "/projects/INN-0003",
    );
    expect(screen.getByText(/Exploration, Stopped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Digital twin" }));
    expect(screen.getByText("Detail of digital-twin")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    api.listRadarMismatches.mockResolvedValue({ items: [], total: 0 });
    renderView();
    expect(
      await screen.findByText("Radar and projects agree"),
    ).toBeInTheDocument();
  });

  it("shows an error", async () => {
    api.listRadarMismatches.mockRejectedValue(new Error("Forbidden"));
    renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  });

  const quiet = (n: number, key: RadarMismatch["reason_key"], ring: string) =>
    Array.from({ length: n }, (_, i) => ({
      ...mismatch,
      technology_id: `${key}-${i}`,
      topic_slug: `${key}-${i}`,
      name: `Tech ${key} ${i}`,
      ring,
      reason_key: key,
      reason: "The ring is Invest, but no linked project is active.",
      projects: [],
    }));

  it("explains how to start when no project is linked to any technology", async () => {
    api.listRadarMismatches.mockResolvedValue({
      items: quiet(3, "invest_without_active_project", "Invest"),
      total: 3,
    });
    renderView();
    expect(
      await screen.findByText("No project is linked to a technology yet"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Radar check" })).toBeVisible();
  });

  it("groups by reason, collapses long groups and filters", async () => {
    const items = [
      ...quiet(7, "invest_without_active_project", "Invest"),
      { ...mismatch, reason_key: "all_projects_stopped" as const },
    ];
    api.listRadarMismatches.mockResolvedValue({ items, total: items.length });
    renderView();
    const heading = await screen.findByRole("heading", {
      name: "Invest without an active project (7)",
    });
    const card = heading.closest("li") as HTMLElement;
    expect(
      within(card).getAllByRole("button", { name: /^Tech / }),
    ).toHaveLength(5);
    fireEvent.click(within(card).getByRole("button", { name: "Show all 7" }));
    expect(
      within(card).getAllByRole("button", { name: /^Tech / }),
    ).toHaveLength(7);
    fireEvent.click(
      screen.getByRole("button", { name: /^Invest without an active/ }),
    );
    expect(
      screen.getByRole("button", { name: /^Invest without an active/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});
