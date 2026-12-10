import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "../../src/radar/Sidebar";
import { ConfirmProvider } from "../../src/shared/ConfirmDialog";
import type { FilterState, RadarData } from "../../src/radar/types";

vi.mock("../../src/shared/CyclePicker", () => ({ CyclePicker: () => null }));
vi.mock("../../src/radar/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("../../src/shared/NodusFooterLink", () => ({
  NodusFooterLink: () => null,
}));
vi.mock("../../src/shared/AuthContext", () => ({
  useAuth: () => ({ isAdmin: true, isWriter: true }),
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

describe("segment add form", () => {
  it("disables Add while the name is empty", async () => {
    render(
      <MemoryRouter>
        <ConfirmProvider>
          <Sidebar
            variant="list"
            entries={[]}
            search=""
            onSearchChange={() => {}}
            onSearchSelect={() => {}}
            data={data}
            filters={filters}
            onFiltersChange={() => {}}
          />
        </ConfirmProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByText("+ Add segment"));
    const add = screen.getByRole("button", { name: "Add" });
    expect(add).toBeDisabled();
    const input = screen.getByPlaceholderText("Segment name");
    fireEvent.change(input, { target: { value: "   " } });
    expect(add).toBeDisabled();
    fireEvent.change(input, { target: { value: "Grid" } });
    expect(add).toBeEnabled();
  });
});
