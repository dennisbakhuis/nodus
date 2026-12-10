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
  InitiativeEditor: ({
    heading,
    leadingRows,
  }: {
    heading?: string;
    leadingRows?: React.ReactNode;
  }) => (
    <section>
      <h3>{heading ?? "Initiatives"}</h3>
      <ul>{leadingRows}</ul>
    </section>
  ),
}));

import { LinkedProjectsList } from "../../src/funnel/LinkedProjectsList";
import { TopicView } from "../../src/topic-detail/TopicView";
import type { TopicDetailNested } from "../../src/topic-detail/types";

const projects = [
  {
    identifier: "INN-0042",
    title: "Grid digital twin",
    phase_label: "Demonstration",
    status: "active" as const,
    relevance: "Core enabler",
  },
];

function detail(extra: Record<string, unknown> = {}): TopicDetailNested {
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
    ...extra,
  } as unknown as TopicDetailNested;
}

function renderView(d: TopicDetailNested) {
  return render(
    <MemoryRouter>
      <TopicView detail={d} showHeroImage={false} showHeaderBadges={false} />
    </MemoryRouter>,
  );
}

describe("LinkedProjectsList", () => {
  it("links each row to the project page", () => {
    render(
      <MemoryRouter>
        <LinkedProjectsList projects={projects} />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("link", { name: "INN-0042 Grid digital twin" }),
    ).toHaveAttribute("href", "/projects/INN-0042");
    expect(screen.getByText("Demonstration")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Core enabler")).toBeInTheDocument();
  });

  it("renders nothing for an empty list", () => {
    const { container } = render(
      <MemoryRouter>
        <LinkedProjectsList projects={[]} />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("TopicView linked projects", () => {
  it("shows the projects in the combined list with funnel access", () => {
    access.canView = true;
    renderView(detail({ linked_projects: projects }));
    expect(
      screen.getByRole("heading", { name: "Projects and initiatives" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "INN-0042 Grid digital twin" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Projects" }),
    ).not.toBeInTheDocument();
  });

  it("shows no projects and the plain heading without funnel access", () => {
    access.canView = false;
    renderView(detail({ linked_projects: projects }));
    expect(screen.queryByRole("link", { name: /INN-0042/ })).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Initiatives" }),
    ).toBeInTheDocument();
  });

  it("shows no project rows without data", () => {
    access.canView = true;
    renderView(detail({ linked_projects: [] }));
    expect(screen.queryByRole("link", { name: /INN-/ })).toBeNull();
  });
});
