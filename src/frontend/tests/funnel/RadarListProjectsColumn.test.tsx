import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ListView } from "../../src/radar/ListView";
import { mockSmallRadarData } from "../../src/radar/__fixtures__/mockRadarData";
import type { FilterState, RadarData } from "../../src/radar/types";

const access = vi.hoisted(() => ({ canView: true }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({ canView: access.canView }),
}));
vi.mock("../../src/api/topics", () => ({
  listGroupsTree: vi.fn().mockResolvedValue([]),
}));

const filters: FilterState = {
  segments: [],
  rings: [],
  movements: [],
  search: "",
  strategicRelevance: [],
  minTrl: null,
  registryStatuses: ["On Radar", "Backlog", "Archive"],
  hasFactsheet: null,
  hasPeerRefs: null,
  timeToMainstream: [],
  personIds: [],
  visibility: "all",
  groupIds: [],
};

const first = mockSmallRadarData.entries[0]!;
const data: RadarData = {
  ...mockSmallRadarData,
  entries: mockSmallRadarData.entries.map((e, i) =>
    i === 0 ? { ...e, technology_id: "tech-a", active_project_count: 3 } : e,
  ),
};

function renderList(extra: Partial<FilterState> = {}) {
  render(
    <MemoryRouter>
      <ListView
        data={data}
        filters={{ ...filters, ...extra }}
        onRowClick={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe("ListView projects column", () => {
  beforeEach(() => {
    access.canView = true;
  });

  it("adds a last Projects column linking to the funnel", () => {
    renderList();
    const headers = screen.getAllByRole("columnheader");
    expect(headers[headers.length - 1]).toHaveTextContent("Projects");
    const link = screen.getByRole("link", {
      name: `3 active projects for ${first.canonical_name}`,
    });
    expect(link).toHaveAttribute(
      "href",
      "/projects?view=all&technology=tech-a",
    );
  });

  it("has no column without funnel access", () => {
    access.canView = false;
    renderList();
    expect(screen.queryByRole("columnheader", { name: "Projects" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("applies the filter with access and ignores it without", () => {
    renderList({ hasActiveProjects: true });
    expect(screen.getByText(first.canonical_name)).toBeInTheDocument();
    expect(
      screen.queryByText(mockSmallRadarData.entries[1]!.canonical_name),
    ).toBeNull();
  });

  it("ignores a URL filter when the caller lacks access", () => {
    access.canView = false;
    renderList({ hasActiveProjects: true });
    expect(
      screen.getByText(mockSmallRadarData.entries[1]!.canonical_name),
    ).toBeInTheDocument();
  });
});
