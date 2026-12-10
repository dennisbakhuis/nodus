import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
const intake = vi.hoisted(() => ({ getIntake: vi.fn() }));
vi.mock("../../src/api/proposals", () => intake);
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

function method(mode: "direct" | "validated", canStart = true) {
  return {
    key: `m-${mode}`,
    name: `Method ${mode}`,
    item_word: "project",
    mode,
    who_may_start: canStart ? "reader" : "writer",
    can_start: canStart,
    tracks: [],
    intake: null,
  };
}

describe("Propose from a technology", () => {
  beforeEach(() => {
    intake.getIntake.mockReset();
    intake.getIntake.mockResolvedValue({ methods: [method("validated")] });
  });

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

  it("says Start a project when every method the reader may start is direct", async () => {
    access.canView = true;
    intake.getIntake.mockResolvedValue({
      methods: [method("direct"), method("validated", false)],
    });
    renderView();
    expect(
      await screen.findByRole("link", {
        name: "Start a project from this technology",
      }),
    ).toBeInTheDocument();
  });

  it("is hidden when the reader may start no project", async () => {
    access.canView = true;
    intake.getIntake.mockResolvedValue({
      methods: [method("direct", false)],
    });
    renderView();
    await waitFor(() =>
      expect(
        screen.queryByRole("link", { name: /from this technology/ }),
      ).toBeNull(),
    );
  });

  it("does not ask for the intake without funnel access", () => {
    access.canView = false;
    renderView();
    expect(intake.getIntake).not.toHaveBeenCalled();
  });
});
