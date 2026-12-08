import { describe, expect, it } from "vitest";
import { mockSmallRadarData } from "../../src/radar/__fixtures__/mockRadarData";
import { applyListFilters, isVisible } from "../../src/radar/filtering";
import {
  filtersFromParams,
  filtersToParams,
} from "../../src/radar/filterParams";
import type { FilterState, RadarData } from "../../src/radar/types";

const base = filtersFromParams(new URLSearchParams(), false);

const entries = mockSmallRadarData.entries.map((e, i) => ({
  ...e,
  active_project_count: i === 0 ? 2 : 0,
}));
const data: RadarData = { ...mockSmallRadarData, entries };

describe("has active projects filter", () => {
  it("is off by default and round-trips through the URL", () => {
    expect(base.hasActiveProjects).toBeNull();
    const on = filtersFromParams(
      new URLSearchParams("has_active_projects=1"),
      false,
    );
    expect(on.hasActiveProjects).toBe(true);
    expect(filtersToParams(on).get("has_active_projects")).toBe("1");
    expect(filtersToParams(base).has("has_active_projects")).toBe(false);
  });

  it("keeps only entries with an active project in the list", () => {
    const filters: FilterState = {
      ...base,
      registryStatuses: ["On Radar"],
      hasActiveProjects: true,
    };
    const out = applyListFilters(
      entries,
      { ...filters, registryStatuses: [] },
      data,
    );
    expect(out.map((e) => e.id)).toEqual([entries[0]!.id]);
  });

  it("dims entries without active projects on the radar", () => {
    const filters: FilterState = { ...base, hasActiveProjects: true };
    expect(isVisible(entries[0]!, data, filters)).toBe(true);
    expect(isVisible(entries[1]!, data, filters)).toBe(false);
  });

  it("treats a missing count as no active project and leaves other filtering alone", () => {
    const filters: FilterState = { ...base, hasActiveProjects: true };
    const { active_project_count: _count, ...bare } = entries[0]!;
    void _count;
    expect(isVisible(bare, data, filters)).toBe(false);
    expect(isVisible(bare, data, { ...base })).toBe(true);
  });
});
