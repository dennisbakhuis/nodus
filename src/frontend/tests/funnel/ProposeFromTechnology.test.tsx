import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const access = vi.hoisted(() => ({ canView: true }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({
    enabled: access.canView,
    canView: access.canView,
    tabLabel: "Projects",
    isLoading: false,
  }),
}));
vi.mock("../../src/manage/api", () => ({
  listPersons: vi.fn().mockResolvedValue([]),
  listMovements: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/topic-detail/InitiativeEditor", () => ({
  InitiativeEditor: () => <section>Initiatives block</section>,
}));

import { TopicView } from "../../src/topic-detail/TopicView";
import type { TopicDetailNested } from "../../src/topic-detail/types";

function detail(): TopicDetailNested {
  return {
    topic: { id: "tp1", canonical_name: "Digital twin", slug: "digital-twin" },
    technology: { id: "t1", hero_image_id: null },
    factsheet: null,
    assessment: null,
    aliases: [],
    recent_events: [],
    peer_references: [],
    peer_reference_count: 0,
    persons: [],
    hero_image_url: null,
  } as unknown as TopicDetailNested;
}

function renderView() {
  return render(
    <MemoryRouter>
      <TopicView
        detail={detail()}
        showHeroImage={false}
        showHeaderBadges={false}
      />
    </MemoryRouter>,
  );
}

describe("Propose from a technology", () => {
  it("links to the proposal form above Initiatives", () => {
    access.canView = true;
    renderView();
    const link = screen.getByRole("link", {
      name: "Propose a project from this technology",
    });
    expect(link.getAttribute("href")).toMatch(
      /^\/projects\/propose\?technology=t1(&|$)/,
    );
    expect(
      link.compareDocumentPosition(screen.getByText("Initiatives block")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("is hidden without funnel access", () => {
    access.canView = false;
    renderView();
    expect(
      screen.queryByRole("link", {
        name: "Propose a project from this technology",
      }),
    ).toBeNull();
  });
});
