import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "../../src/radar/Sidebar";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import type { FilterState, RadarData } from "../../src/radar/types";

const access = vi.hoisted(() => ({ canView: true }));
vi.mock("../../src/shared/CapabilityRoute", () => ({
  useFunnelAccess: () => ({ canView: access.canView }),
}));
vi.mock("../../src/shared/CyclePicker", () => ({ CyclePicker: () => null }));
vi.mock("../../src/radar/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("../../src/shared/NodusFooterLink", () => ({
  NodusFooterLink: () => null,
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isAdmin: false, isWriter: false }),
}));
vi.mock("../../src/radar/ReadOnlyRadarContext", () => ({
  useReadOnlyRadar: () => false,
}));
vi.mock("../../src/manage/api", () => ({
  listPersons: vi.fn().mockResolvedValue([]),
  listSegments: vi.fn().mockResolvedValue([]),
  createSegment: vi.fn(),
  deleteSegment: vi.fn(),
  reorderSegments: vi.fn(),
  updateSegment: vi.fn(),
}));
vi.mock("../../src/api/topics", () => ({
  listGroupsTree: vi.fn().mockResolvedValue([]),
}));

const data = { entries: [], segments: [], cycle: null } as unknown as RadarData;

const filters: FilterState = {
  segments: [],
  rings: [],
  movements: [],
  search: "",
  strategicRelevance: [],
  minTrl: null,
  registryStatuses: ["On Radar"],
  hasFactsheet: null,
  hasPeerRefs: null,
  timeToMainstream: [],
  personIds: [],
  visibility: "all",
  groupIds: [],
};

function renderSidebar(
  onFiltersChange = vi.fn(),
  current: FilterState = filters,
) {
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <Sidebar
          entries={[]}
          search=""
          onSearchChange={() => {}}
          onSearchSelect={() => {}}
          data={data}
          filters={current}
          onFiltersChange={onFiltersChange}
        />
      </ConfirmProvider>
    </MemoryRouter>,
  );
  return onFiltersChange;
}

describe("Sidebar funnel filter", () => {
  beforeEach(() => {
    access.canView = true;
  });

  it("offers the checkbox and sets the filter", () => {
    const onChange = renderSidebar();
    fireEvent.click(screen.getByLabelText("Has active projects"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ hasActiveProjects: true }),
    );
  });

  it("shows it checked and unchecks to no filter", () => {
    const onChange = renderSidebar(vi.fn(), {
      ...filters,
      hasActiveProjects: true,
    });
    const box = screen.getByLabelText("Has active projects");
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ hasActiveProjects: null }),
    );
  });

  it("is hidden without funnel access", () => {
    access.canView = false;
    renderSidebar();
    expect(screen.queryByLabelText("Has active projects")).toBeNull();
    expect(screen.queryByText("Projects")).toBeNull();
  });
});
