import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  filtersToQuery,
  hasActiveFilters,
  resetFilters,
  resolveView,
} from "../../src/funnel/funnelFilters";
import { action, myWork, project } from "./FunnelPageFixtures";

describe("funnel filters and the URL", () => {
  it("round-trips every filter", () => {
    const filters = {
      ...EMPTY_FILTERS,
      view: "all" as const,
      method: "five-phase",
      phase: ["ideation", "exploration"],
      status: ["active" as const, "on_hold" as const],
      track: "tech",
      division: "Operations",
      technology: "t-1",
      q: "grid twin",
      mine: true,
      stale: true,
      archived: true,
      sort: "-last_reviewed_at" as const,
    };
    const params = filtersToParams(filters);
    expect(filtersFromParams(new URLSearchParams(params.toString()))).toEqual(
      filters,
    );
  });

  it("writes nothing for the defaults", () => {
    expect(filtersToParams(EMPTY_FILTERS).toString()).toBe("");
  });

  it("ignores malformed values", () => {
    const parsed = filtersFromParams(
      new URLSearchParams("view=kanban&status=bogus&sort=nope&mine=maybe"),
    );
    expect(parsed).toEqual(EMPTY_FILTERS);
  });

  it("builds the list query", () => {
    expect(
      filtersToQuery({ ...EMPTY_FILTERS, status: ["active"], archived: true }),
    ).toMatchObject({
      status: ["active"],
      include_archived: true,
      mine: undefined,
      sort: undefined,
    });
  });

  it("resets filters but keeps view and sort", () => {
    const reset = resetFilters({
      ...EMPTY_FILTERS,
      view: "all",
      sort: "title",
      q: "x",
      mine: true,
    });
    expect(reset).toEqual({ ...EMPTY_FILTERS, view: "all", sort: "title" });
    expect(hasActiveFilters(reset)).toBe(false);
  });
});

describe("default view", () => {
  it("opens My work when it has content", () => {
    expect(resolveView(EMPTY_FILTERS, myWork({ actions: [action()] }))).toBe(
      "my-work",
    );
  });

  it("opens the table when My work is empty or unknown", () => {
    expect(resolveView(EMPTY_FILTERS, myWork())).toBe("all");
    expect(resolveView(EMPTY_FILTERS, null)).toBe("all");
  });

  it("opens the table when filters are set", () => {
    expect(
      resolveView({ ...EMPTY_FILTERS, q: "x" }, myWork({ owned: [project()] })),
    ).toBe("all");
  });

  it("lets the URL choice win", () => {
    expect(resolveView({ ...EMPTY_FILTERS, view: "my-work" }, myWork())).toBe(
      "my-work",
    );
  });
});
