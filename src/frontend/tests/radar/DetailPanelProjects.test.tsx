import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { DetailPanel } from "../../src/radar/DetailPanel";
import { mockSmallRadarData } from "../../src/radar/__fixtures__/mockRadarData";

const access = vi.hoisted(() => ({ canView: true }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({
    enabled: access.canView,
    canView: access.canView,
    tabLabel: "Projects",
    isLoading: false,
  }),
}));

vi.mock("../../src/api/client", () => ({
  getTopic: vi.fn().mockResolvedValue({
    topic: { id: "topic-0", canonical_name: "X", slug: "x" },
    technology: { id: "tech-0", hero_image_id: null },
    factsheet: null,
    assessment: null,
    aliases: [],
    recent_events: [],
    peer_references: [],
    peer_reference_count: 0,
    persons: [],
    hero_image_url: null,
    linked_projects: [
      {
        identifier: "INN-0001",
        title: "A",
        phase_label: "Idea",
        status: "active",
        relevance: "r",
      },
      {
        identifier: "INN-0002",
        title: "B",
        phase_label: "Idea",
        status: "active",
        relevance: "r",
      },
    ],
  }),
}));

vi.mock("../../src/api/proposals", () => ({
  getIntake: vi.fn().mockResolvedValue({ methods: [] }),
}));

vi.mock("../../src/manage/api", () => ({
  listMovements: vi.fn().mockResolvedValue([]),
}));

const entry = { ...mockSmallRadarData.entries[0]!, technology_id: "tech-0" };

function renderPanel() {
  return render(
    <MemoryRouter>
      <DetailPanel
        entry={entry}
        data={mockSmallRadarData}
        relations={[]}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        syncUrl={false}
      />
    </MemoryRouter>,
  );
}

describe("DetailPanel linked projects line", () => {
  it("links to the funnel table filtered by the technology", async () => {
    access.canView = true;
    renderPanel();
    const link = await screen.findByRole("link", { name: "2 linked projects" });
    expect(link).toHaveAttribute(
      "href",
      "/projects?view=all&technology=tech-0",
    );
  });

  it("is hidden without funnel access", async () => {
    access.canView = false;
    renderPanel();
    await screen.findByRole("dialog");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/linked project/)).not.toBeInTheDocument();
  });
});
